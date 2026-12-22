'use strict';

/**
 * 销售「确认单」：最近 N 天销售单的整单更正（2026-11-28）。
 *
 * 口径（业务负责人定稿）：
 *   · 只改原记录：销售主表 / 销售明细 / S交易明细 / 库存流水；
 *   · 实时库存按四象限：现货→现货对调一行、现货→预订补原码、预订→现货删新码、预订→预订不动；
 *   · 跨现货/预订时库存流水允许新增/删除一条；
 *   · 跨现货/预订改码时履约状态随交易类型同步（现货=已交付、预定=未交付）并同步交付日；
 *   · 5 个上海自然日、写入成功、无售后；本人或管理员。
 *
 * 这里只做编排和业务校验；库存动作全部委托 InventoryService.correctSaleDetailSize。
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { JsonTaskStore } = require('../infrastructure/jsonTaskStore');
const { textValue, personText } = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { relation, V1ReferenceResolver } = require('./v1ReferenceResolver');
// ⭐ 2026-12-09：确认单弹窗的配品/赠品行复用这两件（不新造写入逻辑）：
//   配品 → `accessorySaleOrderService.createDetailsForExistingSale`（挂本单的 S交易明细）；
//   赠品 → `giftRecordService.syncForSale`（写「赠品管理」，按销售单号查重）。
const { createAccessorySaleOrderService, createAccessoryOrderNoCache } = require('./accessorySaleOrderService');
const { createGiftRecordService } = require('./giftRecordService');
const { openCorrectionRows, attachRowLists } = require('./salesCorrectionRows');
const { syncUnpaidRow } = require('./unpaidRow');
const { readConfigTable } = require('./mirror/configRead');
const { saleSizeGroups } = require('../views/scanPageRealm');
const { salesTradeTypeForStock } = require('../config/salesTradeTypePolicy');
const { deliveryForTradeType } = require('../config/salesMovements');
const { SALES_CORRECTION } = require('../config/salesCorrection');
const { logInfo, logWarn } = require('../utils/logger');
const { refreshLiveInventoryMirror } = require('./mirror/liveInventoryRefresh');

const money = (value, label) => {
  const text = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw new Error(SALES_CORRECTION.texts.amountInvalid);
  return Math.round(Number(text) * 100) / 100;
};
const personOpenIds = (value) => (Array.isArray(value) ? value : [value]).flatMap((cell) => {
  if (!cell || typeof cell !== 'object') return [];
  if (Array.isArray(cell.value)) return personOpenIds(cell.value);
  const id = String(cell.id || cell.open_id || cell.user_id || '').trim();
  return id ? [id] : [];
});
const shanghaiStartOfWindow = (now = Date.now(), days = 5) => {
  const sh = new Date(now + 8 * 60 * 60 * 1000);
  const y = sh.getUTCFullYear();
  const m = sh.getUTCMonth();
  const d = sh.getUTCDate();
  const startShanghai = Date.UTC(y, m, d - (days - 1));
  return startShanghai - 8 * 60 * 60 * 1000;
};
const dayKey = (value) => {
  const ms = typeof value === 'number' ? value : Date.parse(String(value || ''));
  return Number.isFinite(ms) ? ms : 0;
};

class SalesCorrectionService {
  constructor({
    gateway, followup, inventory, scanPageService, config = SALES_CORRECTION,
    store, auditDir, now = () => Date.now(), references,
    // 2026-12-09：配品/赠品写入件可注入（用例替身）；不注入 = 懒建真件。
    accessorySales, giftRecords,
    refreshLiveInventoryMirror: refreshMirror,
  } = {}) {
    if (!gateway) throw new Error('SalesCorrectionService requires gateway');
    if (!followup) throw new Error('SalesCorrectionService requires followup');
    if (!inventory) throw new Error('SalesCorrectionService requires inventory');
    this.gateway = gateway;
    this.followup = followup;
    this.inventory = inventory;
    this.scanPageService = scanPageService;
    this.config = config;
    this.now = now;
    this.references = references || new V1ReferenceResolver(gateway);
    // 可注入（用例替身）；不注入就懒建真件 —— 与 `salesOrderService` 的接线同一套口径。
    this.accessorySales = accessorySales || null;
    this.giftRecords = giftRecords || null;
    this.refreshLiveInventoryMirror = typeof refreshMirror === 'function' ? refreshMirror : refreshLiveInventoryMirror;
    this.store = store || new JsonTaskStore({
      dir: path.join(__dirname, '../../data/sales_corrections'),
      idField: 'task_id',
    });
    this.auditDir = auditDir || path.join(__dirname, '../../data/sales_corrections');
    this.queue = Promise.resolve();
  }

  isAdmin(actor = {}) {
    const roles = Array.isArray(actor.roleNames) ? actor.roleNames : [actor.role];
    return roles.includes(this.config.roles.admin) || (actor.permissions || []).includes(this.config.permissions.any);
  }

  canEdit(order, actor = {}) {
    if (!order?.editable) return false;
    if (this.isAdmin(actor)) return true;
    const openId = String(actor.openId || actor.open_id || '').trim();
    const { personFieldMatches } = require('./personFieldService');
    return Boolean(openId) && personFieldMatches({
      tableKey: 'salesEntry', fieldKey: 'sender', value: order.sender_open_ids, operatorOpenId: openId,
    });
  }

  /** 配品写入件（懒建）：复用 salesOrderService 那条路的同一个 service。 */
  accessorySaleService() {
    if (!this.accessorySales) {
      this.accessorySales = createAccessorySaleOrderService({
        gateway: this.gateway,
        orderNoCache: createAccessoryOrderNoCache({ gateway: this.gateway }),
      });
    }
    return this.accessorySales;
  }

  /** 赠品写入件（懒建）：复用扫码销售成功后那同一个 service（按销售单号查重）。 */
  giftRecordWriter() {
    if (!this.giftRecords) this.giftRecords = createGiftRecordService({ gateway: this.gateway });
    return this.giftRecords;
  }

  async list({ actor = {}, days = this.config.windowDays } = {}) {
    const base = await this.followup.listOrders();
    const masterRows = await this.gateway.listAll('salesEntry').catch(() => []);
    const masterById = new Map(masterRows.map((row) => [row.record_id, row]));
    const fields = this.gateway.table('salesEntry').fields;
    const start = shanghaiStartOfWindow(this.now(), days);
    const orders = (base.orders || []).filter((order) => {
      const master = masterById.get(order.record_id);
      const recorded = dayKey(master?.fields?.[fields.recordedAt] ?? order.recorded_at);
      return recorded >= start && recorded <= this.now();
    }).map((order) => {
      const master = masterById.get(order.record_id);
      const mf = master?.fields || {};
      const afterCount = Number(textValue(mf[fields.afterSalesCount]) || 0);
      const afterType = textValue(mf[fields.afterSalesType]).trim();
      const writeStatus = textValue(mf[fields.writeStatus]).trim();
      const reasons = [];
      if (writeStatus && !this.config.allowedWriteStatuses.includes(writeStatus)) reasons.push('status');
      if (afterCount > 0 || afterType) reasons.push('after_sales');
      const preview = {
        ...order,
        sender: personText(mf[fields.sender]),
        sender_open_ids: personOpenIds(mf[fields.sender]),
        after_sales_by: personText(mf[fields.afterSalesBy]),
        after_sales_count: afterCount,
        after_sales_type: afterType,
        write_status: writeStatus,
        gift: textValue(mf[fields.gift]),
        // 2026-12-10：备注也带出来，和赠品/配品一起显示在共用订单卡上。
        remark: textValue(mf[fields.remark]),
        accessory: textValue(mf[fields.accessory]),
        accessory_amount: Number(textValue(mf[fields.accessoryAmount]) || 0),
        total_amount: Number(textValue(mf[fields.totalAmount]) || order.total_amount || 0),
      };
      preview.editable = reasons.length === 0;
      preview.blocked_reasons = reasons;
      preview.can_edit = this.canEdit(preview, actor);
      return preview;
    }).sort((a, b) => dayKey(b.recorded_at) - dayKey(a.recorded_at));
    // 2026-12-09：把本单已有的配品 / 赠品行挂上去（读在 salesCorrectionRows.js）。
    await attachRowLists({ gateway: this.gateway, orders });
    return { days, windowStart: new Date(start).toISOString(), methods: base.methods || [], orders };
  }

  async correct({ submitKey, salesEntryRecordId, details = [], payments = [], gift, accessory, accessoryTotal, accessoryRows, giftRows } = {}, { actor = {}, requestId = '' } = {}) {
    const key = String(submitKey || '').trim();
    if (!key) throw new Error(this.config.texts.submitKeyMissing);
    const taskId = `sales_correction_${crypto.createHash('sha256').update(key).digest('hex').slice(0, 24)}`;
    const fingerprint = JSON.stringify([salesEntryRecordId, details, payments, gift, accessory, accessoryTotal, accessoryRows, giftRows]);
    const existing = await this.store.get(taskId).catch(() => null);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new Error('同一个提交键对应了不同的修改内容');
      if (existing.status === 'completed') return existing.result;
      throw new Error('这次修改结果待核对，请勿重复提交');
    }
    const master = await this.gateway.get('salesEntry', String(salesEntryRecordId || ''));
    if (!master) throw new Error(this.config.texts.notEditable);
    const fields = this.gateway.table('salesEntry').fields;
    const recorded = dayKey(master.fields?.[fields.recordedAt]);
    if (recorded < shanghaiStartOfWindow(this.now(), this.config.windowDays)) throw new Error(this.config.texts.outsideWindow);
    const writeStatus = textValue(master.fields?.[fields.writeStatus]).trim();
    if (writeStatus && !this.config.allowedWriteStatuses.includes(writeStatus)) throw new Error(this.config.texts.statusBlocked);
    if (Number(textValue(master.fields?.[fields.afterSalesCount]) || 0) > 0 || textValue(master.fields?.[fields.afterSalesType]).trim()) {
      throw new Error(this.config.texts.afterSalesBlocked);
    }
    const orderPreview = (await this.list({ actor })).orders.find((order) => order.record_id === salesEntryRecordId);
    if (!orderPreview || !this.canEdit(orderPreview, actor)) throw new Error(this.config.texts.forbidden);
    const detailRows = (await this.gateway.listAll('salesDetail')).filter((row) =>
      strictLinkedRecordIds(row.fields?.[this.gateway.table('salesDetail').fields.salesEntry]).includes(salesEntryRecordId));
    const paymentRows = (await this.gateway.listAll('paymentRecord')).filter((row) =>
      strictLinkedRecordIds(row.fields?.[this.gateway.table('paymentRecord').fields.salesEntry]).includes(salesEntryRecordId));
    const detailById = new Map(detailRows.map((row) => [row.record_id, row]));
    const paymentById = new Map(paymentRows.map((row) => [row.record_id, row]));

    // ⭐ 2026-12-09：配品/赠品**按行**改（读写件在 salesCorrectionRows.js，这里只做接线）。
    const rowBook = await openCorrectionRows({
      gateway: this.gateway, config: this.config, money, salesEntryRecordId, paymentRows,
      accessorySaleService: () => this.accessorySaleService(),
      giftRecordWriter: () => this.giftRecordWriter(),
    });
    const accessoryRowsProvided = Array.isArray(accessoryRows);
    const giftRowsProvided = Array.isArray(giftRows);
    const nextAccessoryRows = accessoryRowsProvided ? rowBook.normalizeAccessoryRows(accessoryRows) : null;
    const nextGiftRows = giftRowsProvided ? rowBook.normalizeGiftRows(giftRows) : null;
    const rowsText = rowBook.text;
    const existingAccessoryRows = rowBook.accessoryRows;
    const existingGiftRows = rowBook.giftRows;
    const behaviorRows = await readConfigTable({ gateway: this.gateway, tableKey: 'behavior' });
    const behaviorFields = this.gateway.table('behavior').fields;
    const codeOfTradeType = (id) => textValue(behaviorRows.find((row) => row.record_id === strictLinkedRecordIds(id)[0])?.fields?.[behaviorFields.code]).trim();

    const changedDetails = [];
    for (const input of Array.isArray(details) ? details : []) {
      const row = detailById.get(String(input?.recordId || ''));
      if (!row) throw new Error(this.config.texts.detailNotFound);
      const detailFields = this.gateway.table('salesDetail').fields;
      const currentSize = await this.inventory.sizeReferences.resolveLinkedCell(row.fields?.[detailFields.size]);
      const currentAmount = textValue(row.fields?.[detailFields.actualAmount]);
      const currentCode = codeOfTradeType(row.fields?.[detailFields.tradeType]);
      const nextSize = input.size === undefined || input.size === '' ? currentSize.size : Number(input.size);
      const nextAmount = input.actualAmount === undefined || String(input.actualAmount).trim() === ''
        ? currentAmount : money(input.actualAmount, this.config.labels.detailAmount);
      const sizeChanged = String(nextSize) !== String(currentSize.size);
      if (!sizeChanged && String(nextAmount) === String(currentAmount)) continue;
      let nextTradeType = null;
      let nextTradeTypeCode = '';
      let productRecordId = strictLinkedRecordIds(row.fields?.[detailFields.product])[0];
      let fromInStock = currentCode === 'SALE_CASH';
      let toInStock = false;
      if (sizeChanged) {
        if (!productRecordId || !this.scanPageService) throw new Error('缺少货品身份，无法校验尺码库存');
        const view = await this.scanPageService.lookup({ recordId: productRecordId, requestId });
        const groups = saleSizeGroups(view);
        const target = [...groups.inStock, ...groups.prepaid, ...groups.folded].find((item) => String(item.size_text) === String(nextSize));
        if (!target) throw new Error(this.config.texts.sizeRequired);
        toInStock = groups.inStock.some((item) => String(item.size_text) === String(nextSize));
        const nextCode = salesTradeTypeForStock({ inStock: toInStock });
        nextTradeTypeCode = nextCode;
        nextTradeType = await this.references.resolveSalesTradeType(nextCode);
      }
      changedDetails.push({
        row, currentSize, currentAmount, currentCode, nextSize, nextAmount, productRecordId,
        fromInStock, toInStock, nextTradeType, nextTradeTypeCode, sizeChanged,
        currentFulfillmentStatus: textValue(row.fields?.[detailFields.fulfillmentStatus]).trim(),
        currentDeliveredAt: row.fields?.[detailFields.deliveredAt] ?? null,
      });
    }

    const changedPayments = [];
    for (const input of Array.isArray(payments) ? payments : []) {
      const row = paymentById.get(String(input?.recordId || ''));
      if (!row) throw new Error(this.config.texts.paymentNotFound);
      const pf = this.gateway.table('paymentRecord').fields;
      const currentAmount = textValue(row.fields?.[pf.amount]);
      const currentMethodId = strictLinkedRecordIds(row.fields?.[pf.method])[0] || '';
      const nextAmount = input.amount === undefined || String(input.amount).trim() === '' ? currentAmount : money(input.amount, this.config.labels.paymentAmount);
      const nextMethodName = String(input.method || '').trim();
      const nextMethod = nextMethodName ? await this.references.resolvePaymentMethod(nextMethodName) : null;
      const methodChanged = nextMethod && (!currentMethodId || nextMethod.recordId !== currentMethodId);
      if (!methodChanged && String(nextAmount) === String(currentAmount)) continue;
      changedPayments.push({ row, nextAmount, nextMethod, methodChanged });
    }

    const currentGiftText = textValue(master.fields?.[fields.gift]).trim();
    const currentAccessoryText = textValue(master.fields?.[fields.accessory]).trim();
    const currentAccessoryAmount = Number(textValue(master.fields?.[fields.accessoryAmount]) || 0);
    const nextGiftText = giftRowsProvided ? rowsText(nextGiftRows) : (gift === undefined ? currentGiftText : String(gift));
    const nextAccessoryText = accessoryRowsProvided ? rowsText(nextAccessoryRows) : (accessory === undefined ? currentAccessoryText : String(accessory));
    const nextAccessoryAmount = accessoryRowsProvided
      ? Math.round(nextAccessoryRows.reduce((sum, row) => sum + Number(row.amount || 0), 0) * 100) / 100
      : (accessoryTotal === undefined ? currentAccessoryAmount : money(accessoryTotal, this.config.labels.accessoryAmount));
    const existingAccessorySignature = rowBook.accessorySignature(existingAccessoryRows);
    const nextAccessorySignature = accessoryRowsProvided ? rowBook.accessorySignature(nextAccessoryRows) : existingAccessorySignature;
    const existingGiftSignature = rowBook.giftSignature(existingGiftRows);
    const nextGiftSignature = giftRowsProvided ? rowBook.giftSignature(nextGiftRows) : existingGiftSignature;
    const accessoryRowsChanged = accessoryRowsProvided && nextAccessorySignature !== existingAccessorySignature;
    const giftRowsChanged = giftRowsProvided && nextGiftSignature !== existingGiftSignature;
    if (!changedDetails.length && !changedPayments.length
      && nextGiftText === currentGiftText
      && nextAccessoryText === currentAccessoryText
      && Math.abs(nextAccessoryAmount - currentAccessoryAmount) < 0.005
      && !accessoryRowsChanged && !giftRowsChanged) {
      throw new Error(this.config.texts.noChanges);
    }

    // 先算改后的应收 / 已收，禁止改成「已收 > 应收」的负未收。
    const detailAmountById = new Map(detailRows.map((row) => [
      row.record_id, Number(textValue(row.fields?.[this.gateway.table('salesDetail').fields.actualAmount]) || 0),
    ]));
    for (const item of changedDetails) detailAmountById.set(item.row.record_id, Number(item.nextAmount) || 0);
    const projectedDetailTotal = [...detailAmountById.values()].reduce((sum, value) => sum + value, 0);
    const projectedAccessory = nextAccessoryAmount;
    const projectedGrandTotal = projectedDetailTotal + projectedAccessory;
    const paymentAmountById = new Map(paymentRows.map((row) => [
      row.record_id, Number(textValue(row.fields?.[this.gateway.table('paymentRecord').fields.amount]) || 0),
    ]));
    for (const item of changedPayments) paymentAmountById.set(item.row.record_id, Number(item.nextAmount) || 0);
    const projectedPaid = paymentRows.reduce((sum, row) => {
      const status = textValue(row.fields?.[this.gateway.table('paymentRecord').fields.status]).trim();
      return sum + (status === this.config.paymentStatus.unpaid || status === this.config.paymentStatus.refunded
        || status === this.config.paymentStatus.retained ? 0 : (paymentAmountById.get(row.record_id) || 0));
    }, 0);
    if (projectedPaid > projectedGrandTotal) throw new Error(this.config.texts.overpaid);

    // 先冻结任务，再写；失败保留 failed 状态，重试会拒绝以免半截数据被当成新请求。
    await this.store.create({ task_id: taskId, fingerprint, status: 'pending' });
    const audit = { task_id: taskId, request_id: requestId, operator: actor.openId || actor.open_id || '', at: new Date().toISOString(), sales_entry_record_id: salesEntryRecordId, details: [], payments: [] };
    const mirrorRefreshResults = [];
    const mirrorFollowUps = new Map();
    const addMirrorFollowUp = (tableKey, recordId) => {
      const id = String(recordId || '').trim();
      if (id) mirrorFollowUps.set(tableKey + ':' + id, { tableKey, recordId: id });
    };
    try {
      for (const item of changedDetails) {
        let fulfillmentPatch = {};
        let fulfillmentAudit = {};
        if (String(item.nextSize) !== String(item.currentSize.size)) {
          const stock = await this.inventory.correctSaleDetailSize({
            salesDetailRecordId: item.row.record_id,
            salesEntryRecordId,
            productRecordId: item.productRecordId,
            fromSize: item.currentSize.size,
            toSize: item.nextSize,
            fromInStock: item.fromInStock,
            toInStock: item.toInStock,
            operatorOpenId: audit.operator,
            correctionId: taskId,
            correlation: { request_id: requestId, sales_entry_record_id: salesEntryRecordId, task_id: taskId },
          });
          // 履约状态归交易类型：跨类型改码时同步（同类型改码、只改金额不动履约状态）。
          // 现货 = 已交付 + 本次更正时刻的交付日；预定 = 未交付 + 清空交付日。
          if (item.nextTradeType && item.nextTradeTypeCode && item.nextTradeTypeCode !== item.currentCode) {
            const nextFulfillmentStatus = deliveryForTradeType(item.nextTradeTypeCode);
            if (nextFulfillmentStatus && nextFulfillmentStatus !== item.currentFulfillmentStatus) {
              const nextDeliveredAt = nextFulfillmentStatus === deliveryForTradeType('SALE_CASH') ? this.now() : null;
              fulfillmentPatch = { fulfillmentStatus: nextFulfillmentStatus, deliveredAt: nextDeliveredAt };
              fulfillmentAudit = {
                from_fulfillment_status: item.currentFulfillmentStatus,
                to_fulfillment_status: nextFulfillmentStatus,
                from_delivered_at: item.currentDeliveredAt,
                to_delivered_at: nextDeliveredAt,
              };
            }
          }
          audit.details.push({ record_id: item.row.record_id, kind: 'size', from: item.currentSize.size, to: item.nextSize, from_in_stock: item.fromInStock, to_in_stock: item.toInStock, stock, ...fulfillmentAudit });
          if (Array.isArray(stock.liveRecordIds) && stock.liveRecordIds.length) {
            mirrorRefreshResults.push({ liveRecordIds: stock.liveRecordIds, productRecordId: item.productRecordId });
          }
          addMirrorFollowUp('inventoryLedger', stock.ledgerRecordId);
        }
        const df = this.gateway.table('salesDetail').fields;
        const nextSize = await this.inventory.sizeReferences.resolveByNumber(item.nextSize);
        await this.gateway.update('salesDetail', item.row.record_id, {
          size: relation(nextSize.recordId),
          ...(item.sizeChanged && item.nextTradeType ? { tradeType: relation(item.nextTradeType.recordId) } : {}),
          ...(String(item.nextAmount) !== String(item.currentAmount) ? { actualAmount: item.nextAmount } : {}),
          ...fulfillmentPatch,
        }, { correlation: { request_id: requestId } });
        audit.details.push({ record_id: item.row.record_id, kind: 'amount', from: item.currentAmount, to: item.nextAmount });
      }

      for (const item of changedPayments) {
        const pf = this.gateway.table('paymentRecord').fields;
        await this.gateway.update('paymentRecord', item.row.record_id, {
          ...(item.methodChanged ? { method: relation(item.nextMethod.recordId) } : {}),
          ...(String(item.nextAmount) !== String(textValue(item.row.fields?.[pf.amount])) ? { amount: item.nextAmount } : {}),
        }, { correlation: { request_id: requestId } });
        audit.payments.push({ record_id: item.row.record_id, from_method: textValue(item.row.fields?.[pf.method]), to_method: item.nextMethod?.record?.fields?.[this.gateway.table('paymentMethod').fields.name] || '', from: textValue(item.row.fields?.[pf.amount]), to: item.nextAmount });
      }

      const allDetails = (await this.gateway.listAll('salesDetail')).filter((row) =>
        strictLinkedRecordIds(row.fields?.[this.gateway.table('salesDetail').fields.salesEntry]).includes(salesEntryRecordId));
      const totalAmount = allDetails.reduce((sum, row) => sum + Number(textValue(row.fields?.[this.gateway.table('salesDetail').fields.actualAmount]) || 0), 0);
      await this.gateway.update('salesEntry', salesEntryRecordId, {
        totalAmount,
        gift: nextGiftText,
        accessory: nextAccessoryText,
        accessoryAmount: nextAccessoryAmount,
      }, { correlation: { request_id: requestId } });

      // 差额先进「未收款」行，再把配品行挂到本单的交易明细上（挂哪条见 replaceAccessoryRows）。
      await this.syncPending(salesEntryRecordId, totalAmount + nextAccessoryAmount, requestId);
      if (accessoryRowsChanged) {
        await rowBook.replaceAccessory({ nextRows: nextAccessoryRows, operatorOpenId: audit.operator, requestId });
        audit.accessory_rows = nextAccessoryRows.map((row) => ({ accessory_record_id: row.accessoryRecordId, quantity: row.quantity, amount: row.amount }));
      }
      if (giftRowsChanged) {
        await rowBook.replaceGift({
          nextRows: nextGiftRows,
          orderNo: textValue(master.fields?.[fields.orderNo]).trim(),
          requestId,
        });
        audit.gift_rows = nextGiftRows.map((row) => ({ accessory_record_id: row.accessoryRecordId, quantity: row.quantity }));
      }
      if (mirrorRefreshResults.length || mirrorFollowUps.size) {
        addMirrorFollowUp('salesEntry', salesEntryRecordId);
        try {
          await this.refreshLiveInventoryMirror(this.gateway, mirrorRefreshResults, {
            source: 'sales_correction', taskId,
            ...(mirrorFollowUps.size ? { followUpRecords: [...mirrorFollowUps.values()] } : {}),
          });
        } catch (error) {
          logWarn('live_inventory.mirror_refresh.run_failed', {
            request_id: requestId, task_id: taskId, source: 'sales_correction',
            error: String(error?.message || error).slice(0, 300),
          });
        }
      }
      await fs.promises.mkdir(this.auditDir, { recursive: true });
      await fs.promises.writeFile(path.join(this.auditDir, `${taskId}.audit.json`), JSON.stringify(audit, null, 2));
      await this.store.update(taskId, { status: 'completed', result: { ok: true, total_amount: totalAmount, audit } });
      logInfo('sales.correction.applied', { request_id: requestId, sales_entry_record_id: salesEntryRecordId, task_id: taskId });
      this.followup.ordersCache?.invalidate?.();
      return { ok: true, total_amount: totalAmount, audit };
    } catch (error) {
      await this.store.update(taskId, { status: 'failed', error: String(error?.message || error) }).catch(() => undefined);
      logWarn('sales.correction.failed', { request_id: requestId, sales_entry_record_id: salesEntryRecordId, task_id: taskId, error: String(error?.message || error) });
      throw error;
    }
  }

  /** 差额落「未收」：口径与交割单付款**同一份实现**（services/unpaidRow.js）。 */
  async syncPending(salesEntryRecordId, grandTotal, requestId) {
    await syncUnpaidRow({
      gateway: this.gateway,
      salesEntryRecordId,
      receivable: grandTotal,
      statuses: this.config.paymentStatus,
      tradeDirection: this.config.tradeDirection.income,
      multiplePendingError: this.config.texts.multiplePending,
      correlation: { request_id: requestId, sales_entry_record_id: salesEntryRecordId },
    });
  }
}

module.exports = { SalesCorrectionService, shanghaiStartOfWindow, personOpenIds };
