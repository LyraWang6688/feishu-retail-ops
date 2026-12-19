'use strict';

/**
 * 售后（衍生单）· **换货写入**（异步 worker 调它；表单 POST 只做本地形状校验 + 入队）。
 *
 * 2026-10-29 定稿 + 2026-11-11 业务负责人补充：
 *   · 不新建销售主表 / 售后单：在原主表上累加售后类型「换货」、售后次数 +1、**总金额按差价回填**；
 *   · 货：原明细 → **已换货**（2026-12-08 起与退货区分）；**新增一条销售明细**（已交付 / 交易类型=换货 / 销售日=点击当天 /
 *         金额=她填的实收金额）；库存两条（旧鞋回门盒 / 新鞋出门盒）；
 *   · 钱：只看差价 —— 补差价 `-收款-NN`（收入/已收款）、退差价 `-退款-NN`（退回/已退款）；
 *   · 三块关联（销售明细 / 库存流水 / 收款明细）都写回**原销售主表**（双向关联自动回显）；
 *   · 幂等：本地任务记录按 requestId 分片，每步写完落盘 —— 重试/断点续做不重复写。
 */
const path = require('node:path');
const { JsonTaskStore } = require('../infrastructure/jsonTaskStore');
const { textValue } = require('./v1BitableGateway');
const { salesLinkRecordIds } = require('./afterSalesLinkIds');
const { InventoryService } = require('./inventoryService');
const { V1ReferenceResolver, relation } = require('./v1ReferenceResolver');
const { personPatch } = require('./personFieldService');
const { nextId, stateFor } = require('./salesRecordIds');
const { createPaymentMethodsService } = require('./paymentMethodsService');
const { createSamplePromotionService } = require('./samplePromotionService');
const { AFTER_SALES_EXCHANGE: EX } = require('../config/afterSalesExchange');
const { AFTER_SALES_SETTLEMENT } = require('../config/afterSalesSettlement');
const { logInfo, logWarn } = require('../utils/logger');
const { refreshLiveInventoryMirror } = require('./mirror/liveInventoryRefresh');

const DEFAULT_STORE_DIR = path.join(__dirname, '../../data/after_sales_exchanges');
const REQUEST_ID_PATTERN = /^[0-9a-f-]{36}$/i;
const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });

const normalizeList = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? item : (item?.name || item?.text || '')))
      .map((item) => String(item || '').trim()).filter(Boolean);
  }
  const text = String(value ?? '').trim();
  return text ? [text] : [];
};
const numberOrNull = (value) => {
  const text = textValue(value).trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};

class AfterSalesExchangeService {
  constructor(options = {}) {
    if (!options.gateway) throw new Error('AfterSalesExchangeService requires gateway');
    this.gateway = options.gateway;
    this.inventory = options.inventory || new InventoryService({ gateway: this.gateway });
    this.references = options.references || new V1ReferenceResolver(this.gateway);
    this.paymentMethods = options.paymentMethods || createPaymentMethodsService(this.gateway);
    this.samples = options.samples || createSamplePromotionService({ inventory: this.inventory });
    this.refreshLiveInventoryMirror = typeof options.refreshLiveInventoryMirror === 'function'
      ? options.refreshLiveInventoryMirror : refreshLiveInventoryMirror;
    this.now = options.now || (() => Date.now());
    this.store = options.store || new JsonTaskStore({
      dir: options.dir || EX.jobsDir || DEFAULT_STORE_DIR,
      idField: 'request_id',
    });
  }

  get texts() { return EX.texts; }

  /** 只校验表单形状（不读飞书）：POST 立刻返回；飞书校验留给后台 worker。 */
  validateShape(payload = {}) {
    const requestId = String(payload.requestId || '').trim();
    if (!REQUEST_ID_PATTERN.test(requestId)) throw badRequest(this.texts.needRequestId);
    const salesEntryRecordId = String(payload.salesEntryRecordId || '').trim();
    if (!salesEntryRecordId) throw badRequest(this.texts.needEntry);
    const detailRecordId = String(payload.detailRecordId || '').trim();
    if (!detailRecordId) throw badRequest(this.texts.needDetail);
    const scenario = String(payload.scenario || payload.kind || '').trim();
    const validScenarios = Object.values(EX.scenarios);
    if (!scenario) throw badRequest(this.texts.needScenario);
    if (!validScenarios.includes(scenario)) throw badRequest(this.texts.invalidScenario);
    const out = { requestId, salesEntryRecordId, detailRecordId, scenario };
    if (scenario === EX.scenarios.NEW_ITEM) {
      out.newProductRecordId = String(payload.newProductRecordId || '').trim();
      if (!out.newProductRecordId) throw badRequest(this.texts.needNewProduct);
      const rawAmount = String(payload.newAmount ?? '').trim();
      if (!rawAmount) throw badRequest(this.texts.needNewAmount);
      const amount = Number(rawAmount);
      // 2026-11-26：0 元换货（赠品 / 补发）允许；只按差价处理钱。
      if (!Number.isFinite(amount) || amount < 0) throw badRequest(this.texts.needNewAmount);
      out.newAmount = amount;
      const method = String(payload.diffPaymentMethod || payload.paymentMethod || '').trim();
      out.diffMethodName = method;
    }
    const newSize = Number(String(payload.newSize ?? '').trim());
    if (!Number.isFinite(newSize) || newSize <= 0) throw badRequest(this.texts.needNewSize);
    out.newSize = newSize;
    const samplePromotionRaw = String(payload.samplePromotionSize || payload.sample_promotion_size || '').trim();
    if (samplePromotionRaw) {
      // 2026-12-19：补样品选择必须是「货品recordId:尺码」（与扫码销售同一格式）。
      // 不再接受纯尺码：否则补样品不知道要补哪个货品的样品（货品组下会补错）。
      const match = /^([^:\s]+):([1-9]\d*)$/.exec(samplePromotionRaw);
      if (!match) throw badRequest(this.texts.samplePromotionInvalid);
      const samplePromotionSize = Number(match[2]);
      if (!Number.isFinite(samplePromotionSize) || samplePromotionSize <= 0) throw badRequest(this.texts.samplePromotionInvalid);
      out.samplePromotionSize = samplePromotionSize;
      out.samplePromotionProductId = match[1];
    } else {
      out.samplePromotionSize = 0;
      out.samplePromotionProductId = '';
    }
    return out;
  }

  /** 后台 worker 用：读飞书原单/明细/新货品/尺码/差价方式（不写任何东西）。 */
  async prepare(payload = {}) {
    const shaped = this.validateShape(payload);
    const entryFields = this.gateway.table('salesEntry').fields;
    const detailFields = this.gateway.table('salesDetail').fields;

    // ⭐ 2026-11-11（提速）：原单 / 原明细互不依赖 ⇒ 并行读
    const [entry, detail] = await Promise.all([
      this.gateway.get('salesEntry', shaped.salesEntryRecordId),
      this.gateway.get('salesDetail', shaped.detailRecordId),
    ]);
    if (!entry) throw badRequest(this.texts.entryNotFound);
    const orderNo = textValue(entry.fields?.[entryFields.orderNo]).trim();
    if (!detail) throw badRequest(this.texts.detailNotFound);
    if (!salesLinkRecordIds(detail.fields?.[detailFields.salesEntry]).includes(shaped.salesEntryRecordId)) {
      throw badRequest(this.texts.detailNotInEntry);
    }
    const status = textValue(detail.fields?.[detailFields.fulfillmentStatus]).trim();
    if (status === EX.original.fulfillmentStatus) throw badRequest(this.texts.alreadyReturned);
    if (!EX.original.returnableStatuses.includes(status)) throw badRequest(this.texts.detailNotExchangeable);
    const originalAmount = numberOrNull(detail.fields?.[detailFields.actualAmount]);
    if (originalAmount == null) throw badRequest(this.texts.originalAmountMissing);
    // 2026-11-26：原明细金额 0（0 元单）允许换货；差价 = 新金额 − 0。
    if (originalAmount < 0) throw badRequest(this.texts.originalAmountInvalid);
    const originalProductId = salesLinkRecordIds(detail.fields?.[detailFields.product])[0] || '';
    if (!originalProductId) throw badRequest(this.texts.missingOriginalProduct);
    const originalSizeRecordId = salesLinkRecordIds(detail.fields?.[detailFields.size])[0] || '';
    if (!originalSizeRecordId) throw badRequest(this.texts.missingOriginalSize);

    const sizeFields = this.gateway.table('sizeManagement').fields;
    const originalSizeRecord = await this.gateway.get('sizeManagement', originalSizeRecordId);
    const originalSize = Number(textValue(originalSizeRecord?.fields?.[sizeFields.size]));
    if (!Number.isFinite(originalSize)) throw badRequest(this.texts.originalSizeUnreadable);
    // 页面只传尺码数字（销售尺码分组模型里没有 size 记录 id）⇒ 按数字反查「尺码管理」记录。
    // ⭐ 2026-11-11（提速）：尺码表 & 交易类型（行为配置）互不依赖 ⇒ 并行读
    const [sizeRows, behavior] = await Promise.all([
      this.gateway.listAll('sizeManagement'),
      this.references.resolveBehavior(EX.newLine.tradeTypeCode),
    ]);
    const newSizeRecord = (sizeRows || []).find((row) =>
      Number(textValue(row.fields?.[sizeFields.size])) === shaped.newSize) || null;
    if (!newSizeRecord) throw badRequest(this.texts.newSizeNotFound);
    const newSizeRecordId = newSizeRecord.record_id;
    const newSize = shaped.newSize;

    let newProductRecordId = originalProductId;
    let newAmount = originalAmount;
    let diff = 0;
    if (shaped.scenario === EX.scenarios.NEW_ITEM) {
      newProductRecordId = shaped.newProductRecordId;
      const newProduct = await this.gateway.get('product', newProductRecordId);
      if (!newProduct) throw badRequest(this.texts.newProductNotFound);
      newAmount = shaped.newAmount;
      diff = Number((newAmount - originalAmount).toFixed(2));
    }
    if (shaped.samplePromotionSize && shaped.samplePromotionProductId !== newProductRecordId) {
      throw badRequest(this.texts.samplePromotionInvalid);
    }

    // ⭐ 换到「只有样品」的尺码：必须让用户选另一个尺码补样品（复用销售补样品口径）。
    let liveCandidates = [];
    if (typeof this.inventory.sampleReplacementCandidates === 'function') {
      const liveRecords = typeof this.inventory.readLiveInventoryForProduct === 'function'
        ? await this.inventory.readLiveInventoryForProduct(newProductRecordId)
        : null;
      liveCandidates = await this.inventory.sampleReplacementCandidates(
        newProductRecordId, liveRecords ? { liveRecords } : {},
      );
    }
    const currentSize = (liveCandidates || []).find((item) => Number(item.size) === Number(newSize));
    const sampleOnly = Boolean(currentSize
      && Number(currentSize.sampleCount) > 0
      && Number(currentSize.doorBoxCount) === 0);
    if (sampleOnly) {
      const chosen = Number(shaped.samplePromotionSize) || 0;
      const sampleCfg = EX.sampleReplacement || {};
      // 普通候选：当前有门盒 / 空状态；原尺码无条件追加（它可能还没回库）。
      const allowed = (liveCandidates || [])
        .filter((item) => Number(item.doorBoxCount) > 0 && Number(item.size) !== Number(newSize))
        .map((item) => Number(item.size));
      if (sampleCfg.includeOriginalSize !== false && Number(originalSize) !== Number(newSize)) {
        if (!allowed.includes(Number(originalSize))) allowed.push(Number(originalSize));
      }
      if (!chosen) throw badRequest(this.texts.needSamplePromotion);
      if (!allowed.includes(chosen)) throw badRequest(this.texts.samplePromotionInvalid);
    }

    // 2026-11-26：读原单收款；未收款时换货不建差价行，原未收款行改成新鞋金额。
    const paymentFields = this.gateway.table('paymentRecord').fields;
    const paymentState = await stateFor({
      gateway: this.gateway, tableKey: 'paymentRecord',
      entryIds: [shaped.salesEntryRecordId], idField: paymentFields.receiptId,
    });
    const statusOf = (row) => textValue(row?.fields?.[paymentFields.status]).trim();
    const amountOf = (row) => numberOrNull(row?.fields?.[paymentFields.amount]) || 0;
    const paidAmount = (paymentState.rows || [])
      .filter((row) => AFTER_SALES_SETTLEMENT.statuses.paid.includes(statusOf(row)))
      .reduce((sum, row) => sum + amountOf(row), 0);
    const unpaidRows = (paymentState.rows || [])
      .filter((row) => AFTER_SALES_SETTLEMENT.statuses.unpaid.includes(statusOf(row)));

    let method = null;
    // 未收款：不补/退差价，也就不需要「差价方式」。
    if (diff !== 0 && paidAmount > 0) {
      if (!shaped.diffMethodName) throw badRequest(this.texts.needDiffMethod);
      const listed = await this.paymentMethods.listWithVouchers();
      const detailed = listed?.detailed || listed?.items || [];
      const hit = detailed.find((item) => item.name === shaped.diffMethodName && item.recordId);
      if (!hit) throw badRequest(this.texts.unknownPaymentMethod);
      if (diff < 0 && hit.refundable === false) throw badRequest(this.texts.diffMethodNotAllowed);
      method = hit;
    }

    return {
      ...shaped, orderNo, originalAmount, originalProductId, originalSize,
      newProductRecordId, newSizeRecordId, newSize, newAmount, diff, method,
      exchangeBehaviorRecordId: behavior.recordId,
      moneyMode: diff > 0 ? EX.money.collect : (diff < 0 ? EX.money.refund : ''),
      paidAmount, unpaidRows,
    };
  }

  /** 执行一次换货写入（异步 worker 调用）。 */
  async execute(payload = {}, options = {}) {
    const requestId = String(payload?.requestId || '').trim();
    if (!REQUEST_ID_PATTERN.test(requestId)) throw badRequest(this.texts.needRequestId);
    const storeId = `after_sales_exchange_${requestId}`;
    let progress = await this.store.get(storeId);
    if (progress?.status === 'completed' && progress.result) return progress.result;

    const save = (patch) => this.store.update(storeId, patch);
    // ⭐ 半写入恢复：prepare 成功就冻结快照；重试不再重新校验已被自己改成「已退货」的原明细。
    let prepared = progress?.prepared || null;
    if (!prepared) {
      prepared = await this.prepare(payload);
      if (!progress) progress = await this.store.create({ request_id: storeId, status: 'preparing', payload });
      progress = await save({ status: 'prepared', prepared });
    }

    const detailFields = this.gateway.table('salesDetail').fields;

    // ① 原明细 → 已退货（幂等）
    const current = await this.gateway.get('salesDetail', prepared.detailRecordId);
    const currentStatus = textValue(current?.fields?.[detailFields.fulfillmentStatus]).trim();
    if (currentStatus !== EX.original.fulfillmentStatus) {
      if (!EX.original.returnableStatuses.includes(currentStatus)) {
        throw new Error(`${this.texts.detailNotExchangeable}（当前：${currentStatus || '空'}）`);
      }
      await this.gateway.update('salesDetail', prepared.detailRecordId, {
        fulfillmentStatus: EX.original.fulfillmentStatus,
      }, { correlation: options.correlation });
    }
    await save({ status: 'original_marked', original_marked_at: new Date().toISOString() });

    // ② 新明细：**重试幂等** —— 先复用任务记录里已建的那条；没有才排号新建。
    //   ⚠️ 不能每次重试都"算下一个号"：上次已建的是 -02，这次算出来是 -03，
    //      照着 -03 去找当然找不到 ⇒ 又建一条（2026-12-13 真实事故：3 条重复）。
    const savedNew = progress?.new_detail || {};
    let newDetailRecordId = String(savedNew.record_id || '').trim();
    let detailId = String(savedNew.detail_id || '').trim();
    if (!newDetailRecordId) {
      const read = await stateFor({
        gateway: this.gateway, tableKey: 'salesDetail',
        entryIds: [prepared.salesEntryRecordId], idField: detailFields.detailId,
      });
      detailId = nextId({ state: read.state, orderNo: prepared.orderNo, kind: 'detail' });
      const existing = (read.rows || []).find((row) =>
        textValue(row.fields?.[detailFields.detailId]).trim() === detailId) || null;
      newDetailRecordId = existing?.record_id || '';
      if (!newDetailRecordId) {
        const created = await this.gateway.create('salesDetail', {
          salesEntry: relation(prepared.salesEntryRecordId),
          ...(detailId ? { detailId } : {}),
          product: relation(prepared.newProductRecordId),
          size: relation(prepared.newSizeRecordId),
          actualAmount: prepared.newAmount,
          soldAt: this.now(),
          // ⭐ 2026-12-03：换货的新鞋是当场交出去的 ⇒ 交付日 = 换货时刻（与销售日同刻）。
          deliveredAt: this.now(),
          tradeType: relation(prepared.exchangeBehaviorRecordId),
          fulfillmentStatus: EX.newLine.fulfillmentStatus,
        }, { correlation: options.correlation });
        newDetailRecordId = created.recordId;
      }
    }
    await save({
      status: 'new_detail_created',
      new_detail: { record_id: newDetailRecordId, detail_id: detailId, amount: prepared.newAmount },
      new_detail_created_at: new Date().toISOString(),
    });

    // ③ 库存两条：旧鞋 +1（销售增加）、新鞋 −1（现货销售）；都挂原销售主表
    const sampleCfg = EX.sampleReplacement || {};
    const selectedOriginal = Number(prepared.samplePromotionSize) === Number(prepared.originalSize);
    const restockState = selectedOriginal
      ? (sampleCfg.returnedState?.selected || EX.stock.restockState)
      : (sampleCfg.returnedState?.notSelected || EX.stock.restockState);
    const restockOptions = { correlation: options.correlation, ...(selectedOriginal ? { statePolicy: 'explicit' } : {}) };
    const restock = await this.inventory.applyChange({
      kind: EX.stock.returnedBehaviorCode,
      productRecordId: prepared.originalProductId,
      size: prepared.originalSize,
      ...(payload.operatorOpenId ? { operatorOpenId: payload.operatorOpenId } : {}),
      // 选原尺码 ⇒ 回库直接样品；否则回库门盒。
      state: restockState,
      quantity: EX.stock.quantity,
      sourceRecordId: prepared.detailRecordId,
      salesEntryRecordId: prepared.salesEntryRecordId,
    }, restockOptions);
    const newStock = await this.inventory.applyChange({
      kind: EX.stock.newBehaviorCode,
      productRecordId: prepared.newProductRecordId,
      size: prepared.newSize,
      ...(payload.operatorOpenId ? { operatorOpenId: payload.operatorOpenId } : {}),
      // 减少库存时不参与选行；保留字段只为本地任务形状兼容。
      state: EX.stock.restockState,
      quantity: EX.stock.quantity,
      sourceRecordId: newDetailRecordId,
      // STOCK_SALE_DECREASE 的来源身份是「销售明细」；与正常销售出库同一把键。
      salesDetailRecordId: newDetailRecordId,
      salesEntryRecordId: prepared.salesEntryRecordId,
    }, { correlation: options.correlation });
    await save({ status: 'stock_applied', stock: { restock, new: newStock } });
    // 2026-12-19：加回库存的 liveInventory 新行可能有公式列（库存键/recordID）晚算；
    // 复用现有补刷（立即回读 + 缺列入 pending 重试）。只对 restock（增加库存）刷，
    // 不能用 newStock（减少/删除）的 liveRecordIds。补刷失败只 warn，不影响已成功的换货。
    try {
      const restockLiveIds = restock && Array.isArray(restock.liveRecordIds) ? restock.liveRecordIds : [];
      if (restockLiveIds.length) {
        await this.refreshLiveInventoryMirror(this.gateway, [{ liveRecordIds: restockLiveIds, productRecordId: restock.productRecordId || '' }],
          { source: 'after_sales_exchange', taskId: requestId, batchNo: '' });
      }
    } catch (error) {
      logWarn('live_inventory.mirror_refresh.run_failed', { request_id: requestId, source: 'after_sales_exchange', error: String(error?.message || error).slice(0, 300) });
    }

    // ③b 换到只有样品的尺码：扣掉样品后，按用户选的尺码补回一个样品。
    //     补样品失败只 warn，不回滚已经成功的换货（与销售补样品同一口径）。
    const skipOriginalPromotion = selectedOriginal && sampleCfg.promoteOriginalWhenSelected === false;
    if (newStock && Number(newStock.sampleConsumedQuantity) > 0 && prepared.samplePromotionSize && !skipOriginalPromotion) {
      try {
        const promoted = await this.samples.promote({
          productRecordId: prepared.samplePromotionProductId,
          size: prepared.samplePromotionSize,
          salesDetailRecordId: newDetailRecordId,
          salesEntryRecordId: prepared.salesEntryRecordId,
          operatorOpenId: payload.operatorOpenId || '',
          requestId,
        });
        if (promoted && promoted.ok === false) {
          logWarn('inventory.sample.promotion_failed', {
            job_id: requestId,
            product_record_id: prepared.newProductRecordId,
            size: prepared.samplePromotionSize,
            sales_detail_record_id: newDetailRecordId,
            reason: promoted.code || 'failed',
          });
        }
      } catch (error) {
        logWarn('inventory.sample.promotion_failed', {
          job_id: requestId,
          product_record_id: prepared.newProductRecordId,
          size: prepared.samplePromotionSize,
          sales_detail_record_id: newDetailRecordId,
          error: String(error?.message || error),
        });
      }
    }

    // ④ 钱：未收款 ⇒ 不建差价行，原未收款行改成新鞋金额；已收款 ⇒ 按差价补/退
    let money = progress.money || null;
    if (prepared.paidAmount <= 0) {
      if (!money?.retargeted
        && prepared.newAmount !== prepared.originalAmount
        && prepared.unpaidRows.length) {
        const row = prepared.unpaidRows[0];
        await this.gateway.update('paymentRecord', row.record_id, {
          amount: prepared.newAmount,
        }, { correlation: options.correlation });
        money = { retargeted: true, recordId: row.record_id, amount: prepared.newAmount };
        await save({ status: 'unpaid_retargeted', money });
      }
    } else if (prepared.diff !== 0 && !money?.payment_record_id) {
      const paymentFields = this.gateway.table('paymentRecord').fields;
      const readPay = await stateFor({
        gateway: this.gateway, tableKey: 'paymentRecord',
        entryIds: [prepared.salesEntryRecordId], idField: paymentFields.receiptId,
      });
      const kind = EX.money.kindByMode[prepared.moneyMode];
      const receiptId = nextId({ state: readPay.state, orderNo: prepared.orderNo, kind });
      const found = (readPay.rows || []).find((row) =>
        textValue(row.fields?.[paymentFields.receiptId]).trim() === receiptId) || null;
      let recordId = found?.record_id || '';
      if (!recordId) {
        const created = await this.gateway.create('paymentRecord', {
          salesEntry: relation(prepared.salesEntryRecordId),
          ...(receiptId ? { receiptId } : {}),
          ...(prepared.method ? { method: relation(prepared.method.recordId) } : {}),
          tradeDirection: EX.money.directionByMode[prepared.moneyMode],
          amount: Math.abs(prepared.diff),
          status: EX.money.statusByMode[prepared.moneyMode],
          receivedAt: this.now(),
        }, { correlation: options.correlation });
        recordId = created.recordId;
      }
      money = {
        payment_record_id: recordId,
        receipt_id: receiptId,
        mode: prepared.moneyMode,
        amount: Math.abs(prepared.diff),
        status: EX.money.statusByMode[prepared.moneyMode],
      };
      await save({ status: 'money_recorded', money });
    }

    // ⑤ 原销售主表：售后类型 +1 / 次数 +1 / 总金额按差价回填
    const masterFields = this.gateway.table('salesEntry').fields;
    const entryNow = await this.gateway.get('salesEntry', prepared.salesEntryRecordId);
    const currentTypes = normalizeList(entryNow?.fields?.[masterFields[EX.master.typeField]]);
    const currentCount = Number(textValue(entryNow?.fields?.[masterFields[EX.master.countField]])) || 0;
    const currentTotal = numberOrNull(entryNow?.fields?.[masterFields[EX.master.totalField]]);
    let master = progress.master || null;
    const alreadyApplied = master
      && master.after_sales_count === currentCount
      && normalizeList(master.after_sales_types).join('|') === currentTypes.join('|');
    if (!alreadyApplied) {
      if (master && master.before_sales_count !== currentCount) {
        throw new Error(`原销售单的「售后次数」已被改动（期望 ${master.before_sales_count}，实际 ${currentCount}），请人工核对`);
      }
      const nextTypes = [...new Set([...currentTypes, EX.master.typeValue])];
      const nextTotal = currentTotal == null ? null : Number((currentTotal + prepared.diff).toFixed(2));
      await this.gateway.update('salesEntry', prepared.salesEntryRecordId, {
        [EX.master.typeField]: nextTypes,
        [EX.master.countField]: currentCount + EX.master.countDelta,
        ...(nextTotal == null ? {} : { [EX.master.totalField]: nextTotal }),
        ...personPatch({
          tableKey: 'salesEntry',
          fieldKey: 'afterSalesBy',
          operatorOpenId: payload.operatorOpenId,
          existing: entryNow?.fields?.[masterFields.afterSalesBy],
        }),
      }, { correlation: options.correlation });
      if (nextTotal == null) logWarn('workbench.orders.after_sales.exchange.total_missing', {
        request_id: requestId, sales_entry_record_id: prepared.salesEntryRecordId,
      });
      master = {
        before_sales_count: currentCount,
        after_sales_count: currentCount + EX.master.countDelta,
        after_sales_types: nextTypes,
        total_before: currentTotal,
        total_after: nextTotal,
      };
      await save({ status: 'master_enriched', master });
    }

    const result = {
      action: 'exchange', requestId,
      scenario: prepared.scenario,
      salesEntryRecordId: prepared.salesEntryRecordId,
      orderNo: prepared.orderNo,
      detailRecordId: prepared.detailRecordId,
      newDetail: { record_id: newDetailRecordId, detail_id: detailId },
      moneyMode: prepared.moneyMode,
      diffAmount: prepared.diff,
      money,
      master,
    };
    await save({ status: 'completed', result, completed_at: new Date().toISOString() });
    logInfo('workbench.orders.after_sales.exchange.completed', {
      request_id: requestId,
      action: 'exchange',
      scenario: prepared.scenario,
      sales_entry_record_id: prepared.salesEntryRecordId,
      order_no: prepared.orderNo,
      detail_record_id: prepared.detailRecordId,
      new_detail_record_id: newDetailRecordId,
      money_mode: prepared.moneyMode,
      diff_amount: prepared.diff,
      payment_record_id: money?.payment_record_id || '',
      receipt_id: money?.receipt_id || '',
      after_sales_count: master?.after_sales_count ?? null,
    });
    return result;
  }
}

module.exports = { AfterSalesExchangeService };
