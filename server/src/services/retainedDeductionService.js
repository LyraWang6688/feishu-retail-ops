'use strict';

/**
 * 已留存抵扣写入（异步 worker 调用；2026-12-03 业务负责人定）。
 *
 * 不修改原换货逻辑：
 *   · 新建销售主表 + 销售明细；
 *   · 原「已留存」S交易明细金额改成实际抵扣额、状态改「已收款」，关联原单 + 新单；
 *   · 新单 > 留存：新单补差价；新单 < 留存：剩余退款或继续留存；
 *   · 剩余退款/留存行只关联原单；新单差价行只关联新单。
 */
const path = require('node:path');
const { JsonTaskStore } = require('../infrastructure/jsonTaskStore');
const { textValue } = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { relation } = require('./v1ReferenceResolver');
const { V1ReferenceResolver } = require('./v1ReferenceResolver');
const { InventoryService } = require('./inventoryService');
const { createPaymentMethodsService } = require('./paymentMethodsService');
const { createSalesEntryWithOrderNo } = require('./salesEntryService');
const { nextId, stateFor } = require('./salesRecordIds');
const { RETAINED_DEDUCTION: CFG } = require('../config/retainedDeduction');
const { SALES_STATUS_WRITE_VALUES } = require('../config/salesStatusDimensions');
const { finalizeSalesEntryOnce } = require('./sales/oneShotWrite');
const { logInfo } = require('../utils/logger');
const { createSalesVoucherAttachmentService } = require('./salesVoucherAttachmentService');

const REQUEST_ID_PATTERN = /^[0-9a-f-]{36}$/i;
const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });
const numberOrNull = (value) => {
  const text = textValue(value).trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};
const normalizeLinks = (value) => [...new Set(strictLinkedRecordIds(value))];

class RetainedDeductionService {
  constructor(options = {}) {
    if (!options.gateway) throw new Error('RetainedDeductionService requires gateway');
    this.gateway = options.gateway;
    this.references = options.references || new V1ReferenceResolver(this.gateway);
    this.paymentMethods = options.paymentMethods || createPaymentMethodsService(this.gateway);
    this.inventory = options.inventory || new InventoryService({ gateway: this.gateway });
    this.now = options.now || (() => Date.now());
    // ⭐ 2026-12-04：与扫码销售共用本地共享取号器；不传则保持旧行为。
    this.orderNoAllocator = typeof options.orderNoAllocator === 'function' ? options.orderNoAllocator : null;
    this.store = options.store || new JsonTaskStore({
      dir: options.dir || path.join(__dirname, '../../data/retained_deductions'),
      idField: 'request_id',
    });
  }

  get texts() { return CFG.texts; }

  validateShape(payload = {}) {
    const requestId = String(payload.requestId || '').trim();
    if (!requestId) throw badRequest(this.texts.needRequestId);
    if (!REQUEST_ID_PATTERN.test(requestId)) throw badRequest(this.texts.invalidRequestId);
    const retainedPaymentRecordId = String(payload.retainedPaymentRecordId || '').trim();
    if (!retainedPaymentRecordId) throw badRequest(this.texts.needRetainedRecord);
    const newProductRecordId = String(payload.newProductRecordId || '').trim();
    if (!newProductRecordId) throw badRequest(this.texts.needProduct);
    const newSize = Number(String(payload.newSize ?? '').trim());
    if (!Number.isFinite(newSize) || newSize <= 0) throw badRequest(this.texts.needSize);
    const newAmount = Number(String(payload.newAmount ?? '').trim());
    if (!Number.isFinite(newAmount) || newAmount <= 0) throw badRequest(this.texts.needAmount);
    const remainderMode = String(payload.remainderMode || '').trim();
    const diffPaymentMethod = String(payload.diffPaymentMethod || payload.paymentMethod || '').trim();
    return { requestId, retainedPaymentRecordId, newProductRecordId, newSize, newAmount, remainderMode, diffPaymentMethod };
  }

  async prepare(payload = {}) {
    const shaped = this.validateShape(payload);
    const paymentFields = this.gateway.table('paymentRecord').fields;
    const retained = await this.gateway.get('paymentRecord', shaped.retainedPaymentRecordId);
    if (!retained) throw badRequest(this.texts.retainedNotFound);
    if (textValue(retained.fields?.[paymentFields.status]).trim() !== CFG.statuses.retained) {
      throw badRequest(this.texts.retainedNotAvailable);
    }
    const retainedAmount = numberOrNull(retained.fields?.[paymentFields.amount]);
    if (!Number.isFinite(retainedAmount) || retainedAmount <= 0) throw badRequest(this.texts.retainedAmountInvalid);
    const originalEntryIds = normalizeLinks(retained.fields?.[paymentFields.salesEntry]);
    const originalEntryId = originalEntryIds[0] || '';
    if (!originalEntryId) throw badRequest(this.texts.retainedOrderMissing);

    const entryFields = this.gateway.table('salesEntry').fields;
    const [entry, product, sizeRows] = await Promise.all([
      this.gateway.get('salesEntry', originalEntryId),
      this.gateway.get('product', shaped.newProductRecordId),
      this.gateway.listAll('sizeManagement'),
    ]);
    if (!entry) throw badRequest(this.texts.retainedOrderMissing);
    if (!product) throw badRequest(this.texts.productNotFound);
    const originalOrderNo = textValue(entry.fields?.[entryFields.orderNo]).trim();
    if (!originalOrderNo) throw badRequest(this.texts.retainedOrderMissing);
    const sizeFields = this.gateway.table('sizeManagement').fields;
    const sizeRecord = (sizeRows || []).find((row) =>
      Number(textValue(row.fields?.[sizeFields.size])) === shaped.newSize) || null;
    if (!sizeRecord) throw badRequest(this.texts.sizeNotFound);

    const diff = Number((shaped.newAmount - retainedAmount).toFixed(2));
    let method = null;
    let remainderMode = '';
    if (diff > 0) {
      if (!shaped.diffPaymentMethod) throw badRequest(this.texts.needMethod);
    } else if (diff < 0) {
      remainderMode = shaped.remainderMode || '';
      if (![CFG.modes.refund, CFG.modes.retained].includes(remainderMode)) {
        throw badRequest(this.texts.invalidRemainderMode);
      }
      if (remainderMode === CFG.modes.refund && !shaped.diffPaymentMethod) {
        throw badRequest(this.texts.needMethod);
      }
    }

    if (shaped.diffPaymentMethod && (diff > 0 || remainderMode === CFG.modes.refund)) {
      const listed = await this.paymentMethods.listWithVouchers();
      const detailed = listed?.detailed || listed?.items || [];
      const hit = detailed.find((item) => item.name === shaped.diffPaymentMethod && item.recordId);
      if (!hit) throw badRequest(this.texts.unknownMethod);
      if (diff < 0 && hit.refundable === false) throw badRequest(this.texts.methodNotRefundable);
      method = hit;
    }

    const behavior = await this.references.resolveBehavior(CFG.tradeTypeCode);
    return {
      ...shaped, retainedAmount, originalEntryId, originalOrderNo, diff, remainderMode, method, behavior,
      sizeRecordId: sizeRecord.record_id,
      isVoucher: Boolean(method && strictLinkedRecordIds(
        method.record?.fields?.[this.gateway.table('paymentMethod').fields.voucher],
      ).length),
    };
  }

  async execute(payload = {}, options = {}) {
    const requestId = String(payload?.requestId || '').trim();
    if (!REQUEST_ID_PATTERN.test(requestId)) throw badRequest(this.texts.invalidRequestId);
    const storeId = 'retained_deduction_' + requestId;
    let progress = await this.store.get(storeId);
    if (progress?.status === 'completed' && progress.result) return progress.result;
    const save = (patch) => this.store.update(storeId, patch);
    let prepared = progress?.prepared || null;
    if (!prepared) {
      prepared = await this.prepare(payload);
      if (!progress) progress = await this.store.create({ request_id: storeId, status: 'preparing', payload });
      progress = await save({ status: 'prepared', prepared });
    }
    const correlation = { ...options.correlation, request_id: requestId };

    // ① 新销售主表（单号沿用既有生成器）
    let newEntryId = progress?.new_entry?.record_id || '';
    if (!newEntryId) {
      // ⭐ 2026-12-04：先向共享取号器**预占**（与扫码销售同一份），再带着号建单；
      //   不再自己读销售主表取最大号 —— 那正是今天 0004 撞号的来源。
      const reserved = this.orderNoAllocator ? await this.orderNoAllocator() : null;
      const created = await createSalesEntryWithOrderNo(
        { gateway: this.gateway },
        { task_id: requestId, sender_open_id: payload.operatorOpenId || '' },
        { correlation, ...(reserved?.orderNo ? { orderNo: reserved.orderNo } : {}) },
      );
      if (!created?.recordId) throw new Error('new sales entry missing');
      newEntryId = created.recordId;
      progress = await save({ status: 'entry_created', new_entry: { record_id: newEntryId } });
    }
    const entryFields = this.gateway.table('salesEntry').fields;
    const newEntry = await this.gateway.get('salesEntry', newEntryId);
    const orderNo = textValue(newEntry?.fields?.[entryFields.orderNo]).trim();
    if (!orderNo) throw new Error('new order no missing');

    // ② 新销售明细
    let newDetailId = progress?.new_detail?.record_id || '';
    if (!newDetailId) {
      const detailFields = this.gateway.table('salesDetail').fields;
      const read = await stateFor({
        gateway: this.gateway, tableKey: 'salesDetail',
        entryIds: [newEntryId], idField: detailFields.detailId,
      });
      const detailId = nextId({ state: read.state, orderNo, kind: 'detail' });
      const created = await this.gateway.create('salesDetail', {
        salesEntry: relation(newEntryId),
        ...(detailId ? { detailId } : {}),
        product: relation(prepared.newProductRecordId),
        size: relation(prepared.sizeRecordId),
        actualAmount: prepared.newAmount,
        soldAt: this.now(),
        deliveredAt: this.now(),
        tradeType: relation(prepared.behavior.recordId),
        fulfillmentStatus: CFG.newLineFulfillmentStatus,
      }, { correlation });
      newDetailId = created.recordId;
      progress = await save({ status: 'detail_created', new_detail: { record_id: newDetailId, detail_id: detailId } });
    }

    // ③ 新鞋出库
    if (!progress?.stock) {
      const stock = await this.inventory.applyChange({
        kind: CFG.stock.kind,
        productRecordId: prepared.newProductRecordId,
        size: prepared.newSize,
        ...(payload.operatorOpenId ? { operatorOpenId: payload.operatorOpenId } : {}),
        state: CFG.stock.state,
        quantity: CFG.stock.quantity,
        sourceRecordId: newDetailId,
        salesDetailRecordId: newDetailId,
        salesEntryRecordId: newEntryId,
      }, { correlation });
      progress = await save({ status: 'stock_applied', stock });
    }

    // ④ 原留存记录：金额改成实际抵扣额，状态改**已抵扣**（不是已收款 —— 抵扣不是现金收入），关联原单 + 新单
    const usedAmount = Math.min(prepared.retainedAmount, prepared.newAmount);
    const remainAmount = Number((prepared.retainedAmount - usedAmount).toFixed(2));
    if (!progress?.retained_updated) {
      await this.gateway.update('paymentRecord', prepared.retainedPaymentRecordId, {
        amount: usedAmount,
        status: CFG.statuses.deducted,
        // 2026-12-10（业务负责人）：收付日 = **实际抵扣当天**（客户往来的结清日跟着它走）。
        receivedAt: this.now(),
        salesEntry: relation([prepared.originalEntryId, newEntryId]),
      }, { correlation });
      progress = await save({
        status: 'retained_updated',
        retained_updated: { amount: usedAmount, status: CFG.statuses.deducted },
      });
    }

    // ⑤ 差价 / 剩余金额
    let money = progress?.money || null;
    if (!money) {
      const paymentFields = this.gateway.table('paymentRecord').fields;
      const createPayment = async ({ entryId, entryIds, paymentOrderNo, amount, status, kind, method, direction, receivedAt }) => {
        const read = await stateFor({
          gateway: this.gateway, tableKey: 'paymentRecord', entryIds, idField: paymentFields.receiptId,
        });
        const receiptId = nextId({ state: read.state, orderNo: paymentOrderNo, kind });
        const existing = (read.rows || []).find((row) =>
          textValue(row.fields?.[paymentFields.receiptId]).trim() === receiptId) || null;
        if (existing) return { recordId: existing.record_id, receiptId };
        const created = await this.gateway.create('paymentRecord', {
          salesEntry: relation(entryId),
          ...(receiptId ? { receiptId } : {}),
          ...(method ? { method: relation(method.recordId) } : {}),
          ...(direction ? { tradeDirection: direction } : {}),
          amount,
          status,
          receivedAt,
        }, { correlation });
        return { recordId: created.recordId, receiptId };
      };

      if (prepared.diff > 0) {
        const row = await createPayment({
          entryId: newEntryId,
          entryIds: [newEntryId],
          paymentOrderNo: orderNo,
          amount: prepared.diff,
          status: prepared.isVoucher ? CFG.statuses.pending : CFG.statuses.paid,
          kind: CFG.money.receiptKind,
          method: prepared.method,
          direction: prepared.isVoucher ? '' : CFG.money.collectDirection,
          receivedAt: this.now(),
        });
        money = { mode: CFG.modes.collect, amount: prepared.diff, ...row };
      } else if (prepared.diff < 0 && remainAmount > 0) {
        if (prepared.remainderMode === CFG.modes.refund) {
          const row = await createPayment({
            entryId: prepared.originalEntryId,
            entryIds: [prepared.originalEntryId],
            paymentOrderNo: prepared.originalOrderNo,
            amount: remainAmount,
            status: CFG.statuses.refunded,
            kind: CFG.money.refundKind,
            method: prepared.method,
            direction: CFG.money.refundDirection,
            receivedAt: this.now(),
          });
          money = { mode: CFG.modes.refund, amount: remainAmount, ...row };
        } else {
          const row = await createPayment({
            entryId: prepared.originalEntryId,
            entryIds: [prepared.originalEntryId],
            paymentOrderNo: prepared.originalOrderNo,
            amount: remainAmount,
            status: CFG.statuses.retained,
            kind: CFG.money.retainedKind,
            method: null,
            direction: '',
            receivedAt: this.now(),
          });
          money = { mode: CFG.modes.retained, amount: remainAmount, ...row };
        }
      }
      progress = await save({ status: 'money_recorded', money });
    }

    // ⑥ 新单收口：总金额 / 写入状态
    if (!progress?.entry_finalized) {
      await finalizeSalesEntryOnce(this.gateway, {
        salesEntryRecordId: newEntryId,
        totalAmountKnown: true,
        totalAmount: prepared.newAmount,
        writeStatus: SALES_STATUS_WRITE_VALUES.writeStatus.done,
      }, { correlation });
      progress = await save({ status: 'entry_finalized', entry_finalized: true });
    }

    const result = {
      action: CFG.action,
      requestId,
      retainedPaymentRecordId: prepared.retainedPaymentRecordId,
      retainedEntryId: prepared.originalEntryId,
      newEntryId,
      orderNo,
      newDetailId,
      retainedAmount: prepared.retainedAmount,
      usedAmount,
      remainAmount,
      diff: prepared.diff,
      remainderMode: prepared.remainderMode,
      money,
      newAmount: prepared.newAmount,
    };
    await save({ status: 'completed', result, completed_at: new Date().toISOString() });
    // 2026-12-18：新单也已收口成功 → 同主销售成功路径生成彩色「销售凭证」附件（失败只 warn）。
    await createSalesVoucherAttachmentService({ gateway: this.gateway }).ensureAfterSaleSuccess({ recordId: newEntryId, orderNo, correlation });
    logInfo('workbench.sales.retained_deduction.completed', {
      request_id: requestId,
      retained_payment_record_id: prepared.retainedPaymentRecordId,
      new_sales_entry_record_id: newEntryId,
      order_no: orderNo,
      used_amount: usedAmount,
      remain_amount: remainAmount,
      money_mode: money?.mode || '',
    });
    return result;
  }
}

module.exports = { RetainedDeductionService };
