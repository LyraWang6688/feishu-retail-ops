'use strict';

/**
 * 售后（衍生单）· **退货写入**（异步 worker 调它；表单 POST 只做入队）。
 *
 * 业务负责人 2026-10-29 定稿 / 2026-11-08 落库：
 *   · **不新建销售主表 / 售后单**：在原销售主表上丰富（售后类型多选累加「退货」+ 售后次数 +1）；
 *   · 货：原销售明细「履约状态」→ 已退货；库存流水 +1（行为 =「销售增加」）；
 *        实时库存 +1，落样品还是门盒由库存内核按「编号所有尺码合计」自动判定；
 *   · 钱：**新建一条 S交易明细**（不改原行）——
 *        直接退款：`{单号}-退款-NN` · 支付方式=她选的 · 收支方向=退回 · 钱款状态=已退款；
 *        货款留存：`{单号}-留存-NN` · 支付方式/收支方向不填 · 钱款状态=已留存；
 *        金额 = 这双鞋在销售明细里的金额 · 收付日 = 点击当天 · 关联原销售单；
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
const { AFTER_SALES_SETTLEMENT } = require('../config/afterSalesSettlement');
const { planReturnSettlement } = require('./afterSalesSettlementPlan');
const { createPaymentMethodsService } = require('./paymentMethodsService');
const { AFTER_SALES_DERIVED } = require('../config/afterSalesDerived');
const { logInfo, logWarn } = require('../utils/logger');
const { refreshLiveInventoryMirror } = require('./mirror/liveInventoryRefresh');

const DEFAULT_STORE_DIR = path.join(__dirname, '../../data/after_sales_returns');
const REQUEST_ID_PATTERN = /^[0-9a-f-]{36}$/i;

const normalizeList = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? item : (item?.name || item?.text || '')))
      .map((item) => String(item || '').trim()).filter(Boolean);
  }
  const text = String(value ?? '').trim();
  return text ? [text] : [];
};

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });

const numberOrNull = (value) => {
  const text = textValue(value).trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};

class AfterSalesReturnService {
  constructor(options = {}) {
    if (!options.gateway) throw new Error('AfterSalesReturnService requires gateway');
    this.gateway = options.gateway;
    this.inventory = options.inventory || new InventoryService({ gateway: this.gateway });
    this.references = options.references || new V1ReferenceResolver(this.gateway);
    this.paymentMethods = options.paymentMethods || createPaymentMethodsService(this.gateway);
    this.refreshLiveInventoryMirror = typeof options.refreshLiveInventoryMirror === 'function'
      ? options.refreshLiveInventoryMirror : refreshLiveInventoryMirror;
    this.now = options.now || (() => Date.now());
    this.store = options.store || new JsonTaskStore({
      dir: options.dir || AFTER_SALES_DERIVED.jobsDir || DEFAULT_STORE_DIR,
      idField: 'request_id',
    });
  }

  get texts() { return AFTER_SALES_DERIVED.texts; }

  /**
   * **只校验表单形状**（不读飞书、不写任何东西）—— 表单 POST 走它，保证提交立刻返回。
   * 飞书侧校验（原单是否存在 / 明细状态 / 金额 / 退款方式）全部留给后台 worker 的 `prepare()`。
   * 业务负责人 2026-11-11：「我们就是要实现异步」⇒ POST 不再同步读飞书。
   */
  validateShape(payload = {}) {
    const requestId = String(payload.requestId || '').trim();
    if (!REQUEST_ID_PATTERN.test(requestId)) throw badRequest(this.texts.needRequestId);
    const salesEntryRecordId = String(payload.salesEntryRecordId || '').trim();
    if (!salesEntryRecordId) throw badRequest(this.texts.needEntry);
    const detailRecordId = String(payload.detailRecordId || payload.salesDetailRecordId || '').trim();
    if (!detailRecordId) throw badRequest(this.texts.needDetail);
    const moneyMode = String(payload.moneyMode || '').trim();
    if (!moneyMode) throw badRequest(this.texts.needMoneyMode);
    const modeValues = Object.values(AFTER_SALES_DERIVED.money.modes);
    if (!modeValues.includes(moneyMode)) throw badRequest(this.texts.invalidMoneyMode);
    const paymentMethod = String(payload.paymentMethod || '').trim();
    if (moneyMode === AFTER_SALES_DERIVED.money.modes.REFUND && !paymentMethod) {
      throw badRequest(this.texts.needPaymentMethod);
    }
    return { requestId, salesEntryRecordId, detailRecordId, moneyMode, paymentMethod };
  }

  /**
   * 只读校验 + 读原单/原明细/金额（不写任何东西）。
   * **异步 worker 内部调用**（POST 不再调它，避免十几秒的飞书读把页面卡住）。
   */
  async prepare(payload = {}) {
    const { requestId, salesEntryRecordId, detailRecordId, moneyMode, paymentMethod } = this.validateShape(payload);

    // ⭐ 2026-11-11（提速）：原单 / 原明细互不依赖 ⇒ 并行读（飞书写入前少等一轮）
    const [entry, detail] = await Promise.all([
      this.gateway.get('salesEntry', salesEntryRecordId),
      this.gateway.get('salesDetail', detailRecordId),
    ]);
    if (!entry) throw badRequest(this.texts.entryNotFound);
    const entryFields = this.gateway.table('salesEntry').fields;
    const orderNo = textValue(entry.fields?.[entryFields.orderNo]).trim();
    if (!detail) throw badRequest(this.texts.detailNotFound);
    const detailFields = this.gateway.table('salesDetail').fields;
    if (!salesLinkRecordIds(detail.fields?.[detailFields.salesEntry]).includes(salesEntryRecordId)) {
      throw badRequest(this.texts.detailNotInEntry);
    }
    const fulfillmentStatus = textValue(detail.fields?.[detailFields.fulfillmentStatus]).trim();
    if (fulfillmentStatus === AFTER_SALES_DERIVED.detailFulfillment.RETURNED) {
      throw badRequest(this.texts.alreadyReturned);
    }
    if (!AFTER_SALES_DERIVED.returnableFulfillmentStatuses.includes(fulfillmentStatus)) {
      throw badRequest(this.texts.detailNotReturnable);
    }
    const rawAmount = textValue(detail.fields?.[detailFields.actualAmount]).trim();
    if (!rawAmount) throw badRequest(this.texts.amountMissing);
    // 2026-11-26：0 元单（赠送 / 补发 / 调换）允许退货 —— 只退「货」，不产生退款行。
    const amount = Number(rawAmount);
    if (!Number.isFinite(amount) || amount < 0) throw badRequest(this.texts.amountInvalid);
    const productRecordId = salesLinkRecordIds(detail.fields?.[detailFields.product])[0] || '';
    if (!productRecordId) throw badRequest(this.texts.missingProduct);
    const sizeRecordId = salesLinkRecordIds(detail.fields?.[detailFields.size])[0] || '';
    if (!sizeRecordId) throw badRequest(this.texts.missingSize);
    // ⭐ 2026-11-11（提速）：尺码 & 支付方式候选互不依赖 ⇒ 并行读
    const [sizeRecord, listed] = await Promise.all([
      this.gateway.get('sizeManagement', sizeRecordId),
      moneyMode === AFTER_SALES_DERIVED.money.modes.REFUND
        ? this.paymentMethods.listWithVouchers() : Promise.resolve(null),
    ]);
    const sizeFields = this.gateway.table('sizeManagement').fields;
    const size = Number(textValue(sizeRecord?.fields?.[sizeFields.size]));
    if (!Number.isFinite(size)) throw badRequest(this.texts.sizeUnreadable);

    // 她选的退款方式必须真的在「支付方式管理」里（配置表唯一数据源）
    let method = null;
    // 0 元单没有钱可退 ⇒ 不要求也不校验退款方式。
    if (moneyMode === AFTER_SALES_DERIVED.money.modes.REFUND && amount > 0) {
      const detailed = listed?.detailed || listed?.items || [];
      const hit = detailed.find((item) => item.name === paymentMethod && item.recordId);
      if (!hit) throw badRequest(this.texts.unknownPaymentMethod);
      // ⭐ 「可用于退款」列（「支付方式管理」可选列）：没勾的方式不许拿来做直接退款。
      if (hit.refundable === false) throw badRequest(this.texts.methodNotRefundable);
      method = hit;
    }
    // 2026-11-26：按「原单实际收款」决定退货的钱怎么走（配置化，见 afterSalesSettlement）。
    const paymentFields = this.gateway.table('paymentRecord').fields;
    const paymentState = await stateFor({
      gateway: this.gateway, tableKey: 'paymentRecord',
      entryIds: [salesEntryRecordId], idField: paymentFields.receiptId,
    });
    const statusOf = (row) => textValue(row?.fields?.[paymentFields.status]).trim();
    const amountOf = (row) => numberOrNull(row?.fields?.[paymentFields.amount]) || 0;
    const paidAmount = (paymentState.rows || [])
      .filter((row) => AFTER_SALES_SETTLEMENT.statuses.paid.includes(statusOf(row)))
      .reduce((sum, row) => sum + amountOf(row), 0);
    const unpaidRows = (paymentState.rows || [])
      .filter((row) => AFTER_SALES_SETTLEMENT.statuses.unpaid.includes(statusOf(row)));
    const unpaidAmount = unpaidRows.reduce((sum, row) => sum + amountOf(row), 0);
    const salesDetailsField = this.gateway.table('salesEntry').readOnlyFields?.salesDetails?.name;
    const detailCount = salesDetailsField
      ? (salesLinkRecordIds(entry.fields?.[salesDetailsField]).length || 1)
      : 1;

    return {
      requestId, salesEntryRecordId, orderNo, detailRecordId, moneyMode, paymentMethod, method,
      amount, productRecordId, size, fulfillmentStatus,
      paymentState, paidAmount, unpaidRows, unpaidAmount, detailCount,
    };
  }

  /** 执行一次退货写入（异步 worker 调用）。 */
  async execute(payload = {}, options = {}) {
    const requestId = String(payload?.requestId || '').trim();
    if (!REQUEST_ID_PATTERN.test(requestId)) throw badRequest(this.texts.needRequestId);
    const storeId = `after_sales_return_${requestId}`;
    let progress = await this.store.get(storeId);
    if (progress?.status === 'completed' && progress.result) return progress.result;

    const prepared = await this.prepare(payload);
    const settlement = planReturnSettlement({
      detailAmount: prepared.amount,
      paidAmount: prepared.paidAmount,
      unpaidAmount: prepared.unpaidAmount,
      detailCount: prepared.detailCount,
    });
    const save = (patch) => this.store.update(storeId, patch);
    if (!progress) {
      progress = await this.store.create({ request_id: storeId, status: 'preparing', payload });
    }

    // ① 货：原销售明细 → 已退货（幂等：已经是目标值就跳过）
    const detailFields = this.gateway.table('salesDetail').fields;
    const current = await this.gateway.get('salesDetail', prepared.detailRecordId);
    const currentStatus = textValue(current?.fields?.[detailFields.fulfillmentStatus]).trim();
    if (currentStatus !== AFTER_SALES_DERIVED.detailFulfillment.RETURNED) {
      if (!AFTER_SALES_DERIVED.returnableFulfillmentStatuses.includes(currentStatus)) {
        throw new Error(`${this.texts.detailNotReturnable}（当前：${currentStatus || '空'}）`);
      }
      await this.gateway.update('salesDetail', prepared.detailRecordId, {
        fulfillmentStatus: AFTER_SALES_DERIVED.detailFulfillment.RETURNED,
      }, { correlation: options.correlation });
    }
    await save({ status: 'detail_marked', detail_marked_at: new Date().toISOString() });

    // ② 货：库存流水 + 实时库存（走既有 InventoryService；幂等由库存操作键兜住）
    const stock = await this.inventory.applyChange({
      kind: AFTER_SALES_DERIVED.stockBehaviorCode,
      productRecordId: prepared.productRecordId,
      size: prepared.size,
      ...(payload.operatorOpenId ? { operatorOpenId: payload.operatorOpenId } : {}),
      // 仅作兜底；增加库存时由库存内核按「编号所有尺码合计」自动决定样品/门盒。
      state: AFTER_SALES_DERIVED.defaultRestockState,
      quantity: 1,
      // 本地幂等键用明细 id（同一单退两双不会撞键）；
      // 远端「库存流水.关联销售」= 销售主表 id（该字段指向主表，见 movements.ledgerLink）。
      sourceRecordId: prepared.detailRecordId,
      salesEntryRecordId: prepared.salesEntryRecordId,
    }, { correlation: options.correlation });
    await save({ status: 'stock_applied', stock });
    // 2026-12-19：退货把鞋加回库存后，新 liveInventory 行的公式列可能晚算；复用现有补刷。
    try {
      const stockLiveIds = stock && Array.isArray(stock.liveRecordIds) ? stock.liveRecordIds : [];
      if (stockLiveIds.length) {
        await this.refreshLiveInventoryMirror(this.gateway, [{ liveRecordIds: stockLiveIds, productRecordId: stock.productRecordId || '' }],
          { source: 'after_sales_return', taskId: requestId, batchNo: '' });
      }
    } catch (error) {
      logWarn('live_inventory.mirror_refresh.run_failed', { request_id: requestId, source: 'after_sales_return', error: String(error?.message || error).slice(0, 300) });
    }

    // ③ 钱：新建一条 S交易明细（退款 / 留存）
    let money = progress.money || null;
    // 按结算计划：未收款 / 0 元单不建退款 / 留存行；部分收款只退已收部分。
    if (settlement.createRefund && !money?.payment_record_id) {
      const paymentFields = this.gateway.table('paymentRecord').fields;
      const read = await stateFor({
        gateway: this.gateway, tableKey: 'paymentRecord',
        entryIds: [prepared.salesEntryRecordId], idField: paymentFields.receiptId,
      });
      const isRefund = prepared.moneyMode === AFTER_SALES_DERIVED.money.modes.REFUND;
      const kind = isRefund ? 'refund' : 'retained';
      const receiptId = nextId({ state: read.state, orderNo: prepared.orderNo, kind });
      // 断点重试：同一 receiptId 已经写过 ⇒ 复用（不写第二遍）
      const existing = (read.rows || []).find((row) =>
        textValue(row.fields?.[paymentFields.receiptId]).trim() === receiptId) || null;
      let recordId = existing?.record_id || '';
      if (!recordId) {
        const created = await this.gateway.create('paymentRecord', {
          salesEntry: relation(prepared.salesEntryRecordId),
          ...(receiptId ? { receiptId } : {}),
          ...(isRefund && prepared.method ? { method: relation(prepared.method.recordId) } : {}),
          ...(isRefund ? { tradeDirection: AFTER_SALES_DERIVED.money.refundDirection } : {}),
          amount: settlement.refundAmount,
          status: AFTER_SALES_DERIVED.money.statusByMode[kind],
          receivedAt: this.now(),
        }, { correlation: options.correlation });
        recordId = created.recordId;
      }
      money = {
        payment_record_id: recordId,
        receipt_id: receiptId,
        kind,
        status: AFTER_SALES_DERIVED.money.statusByMode[kind],
        amount: settlement.refundAmount,
      };
      await save({ status: 'money_recorded', money });
    }

    // ⑤ 冲销未收款（未收 / 部分收；配置化：金额改 0 或删除）
    let writeOff = progress.write_off || null;
    if (!writeOff && settlement.writeOffAmount > 0 && prepared.unpaidRows.length) {
      const paymentFields = this.gateway.table('paymentRecord').fields;
      const row = prepared.unpaidRows[0];
      const before = numberOrNull(row.fields?.[paymentFields.amount]) || 0;
      const after = Math.max(0, before - settlement.writeOffAmount);
      const remove = settlement.writeOffMode === 'delete' && after === 0;
      if (remove) {
        await this.gateway.delete('paymentRecord', row.record_id, { correlation: options.correlation });
      } else {
        await this.gateway.update('paymentRecord', row.record_id, { amount: after }, { correlation: options.correlation });
      }
      writeOff = {
        mode: remove ? 'delete' : 'zero',
        recordId: row.record_id,
        before,
        after,
      };
      await save({ status: 'unpaid_written_off', write_off: writeOff });
    }

    // ④ 原销售主表：售后类型多选累加 + 售后次数 +1（幂等：已经加过就跳过）
    const masterFields = this.gateway.table('salesEntry').fields;
    const typeValue = AFTER_SALES_DERIVED.master.typeValueByAction.return;
    const entryNow = await this.gateway.get('salesEntry', prepared.salesEntryRecordId);
    const currentTypes = normalizeList(entryNow?.fields?.[masterFields[AFTER_SALES_DERIVED.master.typeField]]);
    const currentCount = Number(textValue(entryNow?.fields?.[masterFields[AFTER_SALES_DERIVED.master.countField]])) || 0;
    const currentTotal = numberOrNull(entryNow?.fields?.[masterFields[AFTER_SALES_DERIVED.master.totalField]]);
    let master = progress.master || null;
    const alreadyApplied = master
      && master.after_sales_count === currentCount
      && normalizeList(master.after_sales_types).join('|') === currentTypes.join('|');
    if (!alreadyApplied) {
      if (master && master.before_sales_count !== currentCount) {
        throw new Error(`原销售单的「售后次数」已被改动（期望 ${master.before_sales_count}，实际 ${currentCount}），请人工核对`);
      }
      const nextTypes = [...new Set([...currentTypes, typeValue])];
      const nextTotal = currentTotal == null || prepared.amount <= 0
        ? currentTotal
        : Math.max(0, Number((currentTotal - prepared.amount).toFixed(2)));
      await this.gateway.update('salesEntry', prepared.salesEntryRecordId, {
        [AFTER_SALES_DERIVED.master.typeField]: nextTypes,
        [AFTER_SALES_DERIVED.master.countField]: currentCount + AFTER_SALES_DERIVED.master.countDelta,
        ...(prepared.amount > 0 && nextTotal != null ? { [AFTER_SALES_DERIVED.master.totalField]: nextTotal } : {}),
        ...personPatch({
          tableKey: 'salesEntry',
          fieldKey: 'afterSalesBy',
          operatorOpenId: payload.operatorOpenId,
          existing: entryNow?.fields?.[masterFields.afterSalesBy],
        }),
      }, { correlation: options.correlation });
      if (nextTotal == null) {
        logWarn('workbench.orders.after_sales.return.total_missing', {
          request_id: requestId, sales_entry_record_id: prepared.salesEntryRecordId,
        });
      }
      master = {
        before_sales_count: currentCount,
        after_sales_count: currentCount + AFTER_SALES_DERIVED.master.countDelta,
        after_sales_types: nextTypes,
        total_before: currentTotal,
        total_after: nextTotal,
      };
      await save({ status: 'master_enriched', master });
    }

    const result = {
      action: 'return', requestId,
      salesEntryRecordId: prepared.salesEntryRecordId,
      orderNo: prepared.orderNo,
      detailRecordId: prepared.detailRecordId,
      moneyMode: prepared.moneyMode,
      moneySkipped: !settlement.createRefund,
      settlement,
      writeOff,
      money,
      stock,
      master,
    };
    await save({ status: 'completed', result, completed_at: new Date().toISOString() });
    logInfo('workbench.orders.after_sales.completed', {
      request_id: requestId,
      action: 'return',
      sales_entry_record_id: prepared.salesEntryRecordId,
      order_no: prepared.orderNo,
      detail_record_id: prepared.detailRecordId,
      money_mode: settlement.createRefund ? prepared.moneyMode : 'settlement_skipped',
      settlement_rule: settlement.rule,
      refund_amount: settlement.refundAmount,
      write_off_amount: settlement.writeOffAmount,
      payment_record_id: money?.payment_record_id || '',
      receipt_id: money?.receipt_id || '',
      payment_status: money?.status || '',
      after_sales_count: master?.after_sales_count ?? null,
    });
    return result;
  }
}

module.exports = { AfterSalesReturnService };
