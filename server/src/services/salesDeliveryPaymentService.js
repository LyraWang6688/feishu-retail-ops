'use strict';

/**
 * 「销售 → 交割单」页：付款写库（只读页唯一写入口，复用既有收款明细模型）。
 *
 * 业务负责人 2026-10-29 定：
 *   · 一次性付清：改原「未收款」记录 —— 状态/收款方式/收款日/交易方向（券则待平台结算，不写日期/方向）；
 *   · 没付清：新增一条已收款（券则待平台结算），原未收款金额改成剩余；
 *   · 收款方式单选；团购券口径沿用 PaymentService；
 *   · 一单只允许一条未收款；多条 => 人工核对；金额 > 待付 / ≤0 => 拒绝。
 *
 * 🔴 不新增收款表、不写销售主表；`关联销售单` 由飞书双向关联自动挂到主表「收款明细」。
 */
const crypto = require('node:crypto');
const {textValue} = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { relation } = require('./v1ReferenceResolver');
const { postedOf, isPosted } = require('../config/salesStatusDimensions');
const { UNPAID_PAYMENT_STATUS, DELIVERY_PAYMENT } = require('../config/salesDeliveryPage');
const { logWarn } = require('../utils/logger');
const cents = (value) => Math.round(Number(value) * 100);
const E = DELIVERY_PAYMENT.errors;

const createSalesDeliveryPaymentService = ({ gateway, payments, store, now = Date.now } = {}) => {
  if (!gateway || !payments || !store) throw new Error('SalesDeliveryPaymentService requires gateway/payments/store');
  let queue = Promise.resolve();

  const pay = async (input = {}) => {
    const requestId = String(input.requestId || '');
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error(E.badRequestId);
    const salesEntryRecordId = String(input.salesEntryRecordId || '').trim();
    if (!salesEntryRecordId) throw new Error(E.missingOrder);
    // 2026-12-08（业务负责人）：只接受 payments 数组（不做单行兼容）。
    const entries = (Array.isArray(input.payments) ? input.payments : []).map((row) => ({
      method: String(row?.method || '').trim(),
      amount: Number(row?.amount),
    }));
    if (!entries.length) throw new Error(E.missingMethod);
    for (const entry of entries) {
      if (!Number.isFinite(entry.amount) || entry.amount <= 0 || Math.abs(cents(entry.amount) - entry.amount * 100) > 1e-6) {
        throw new Error(E.badAmount);
      }
      if (!entry.method) throw new Error(E.missingMethod);
    }
    const totalCents = entries.reduce((sum, entry) => sum + cents(entry.amount), 0);
    const operatorOpenId = String(input.operatorOpenId || '').trim();
    const fingerprint = JSON.stringify([salesEntryRecordId, entries, operatorOpenId]);
    const taskId = `delivery_payment_${crypto.createHash('sha256').update(requestId).digest('hex').slice(0, 24)}`;

    const work = async () => {
      const existing = await store.get(taskId);
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new Error(E.requestMismatch);
        if (existing.status === 'completed') return existing.result;
        throw new Error(E.retryPending);
      }

      const order = await gateway.get('salesEntry', salesEntryRecordId);
      if (!order) throw new Error(E.orderNotFound);
      const entryFields = gateway.table('salesEntry').fields;
      if (!isPosted(postedOf(order, entryFields))) throw new Error(E.orderNotPosted);

      const paymentFields = gateway.table('paymentRecord').fields;
      const pendingRows = (await payments.recordsForSale(salesEntryRecordId)).filter((record) =>
        textValue(record.fields?.[paymentFields.status]) === UNPAID_PAYMENT_STATUS);
      if (!pendingRows.length) throw new Error(E.noPending);
      if (pendingRows.length > 1) throw new Error(E.multiplePending);
      const pendingRow = pendingRows[0];
      const pendingAmount = Number(textValue(pendingRow.fields?.[paymentFields.amount]));
      if (!Number.isFinite(pendingAmount) || pendingAmount <= 0) throw new Error(E.badPendingAmount);
      // 2026-12-08：合计必须等于待收金额（一分不差）
      if (totalCents !== cents(pendingAmount)) throw new Error(E.amountMismatch(pendingAmount));

      const methodFields = gateway.table('paymentMethod').fields;
      const resolved = [];
      for (const entry of entries) {
        const method = await payments.references.resolvePaymentMethod(entry.method);
        if (!method) throw new Error(E.methodNotFound);
        resolved.push({
          ...entry,
          isVoucher: strictLinkedRecordIds(method.record?.fields?.[methodFields.voucher]).length > 0,
          methodRecordId: method.recordId || '',
        });
      }

      await store.create({ task_id: taskId, fingerprint, status: 'pending' });
      const written = [];
      for (let index = 0; index < resolved.length; index += 1) {
        const row = resolved[index];
        if (index === 0) {
          // 2026-12-08：多方式时这一行只承担本行金额，先把未收款行金额改成它
          if (Math.abs(cents(row.amount) - cents(pendingAmount)) > 1e-6) {
            await gateway.update('paymentRecord', pendingRow.record_id, { amount: row.amount });
          }
          if (row.isVoucher) {
            await gateway.update('paymentRecord', pendingRow.record_id, {
              status: DELIVERY_PAYMENT.platformPendingStatus,
              ...(row.methodRecordId ? { method: relation(row.methodRecordId) } : {}),
            });
            written.push({ recordId: pendingRow.record_id, amount: row.amount, method: row.method, status: DELIVERY_PAYMENT.platformPendingStatus });
          } else {
            await payments.collectPendingReceipt(pendingRow.record_id, {
              salesEntryRecordId, amount: row.amount, method: row.method, receivedAt: now(),
            });
            written.push({ recordId: pendingRow.record_id, amount: row.amount, method: row.method, status: DELIVERY_PAYMENT.paidStatus });
          }
        } else {
          const created = await payments.record({ salesEntryRecordId, method: row.method, amount: row.amount, receivedAt: now() });
          if (row.isVoucher && created.recordId) {
            await gateway.update('paymentRecord', created.recordId, { status: DELIVERY_PAYMENT.platformPendingStatus });
          }
          written.push({ recordId: created.recordId, amount: row.amount, method: row.method, status: row.isVoucher ? DELIVERY_PAYMENT.platformPendingStatus : DELIVERY_PAYMENT.paidStatus });
        }
      }
      const result = {
        recordId: written[0]?.recordId || '',
        pendingAmount: 0,
        status: written[0]?.status || DELIVERY_PAYMENT.paidStatus,
        written,
      };
      await store.update(taskId, { status: 'completed', result });
      return result;
    };

    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next.catch((error) => {
      logWarn('workbench.sales.payment.failed', { reason: 'delivery_payment', error: error.message });
      throw error;
    });
  };

  return { pay };
};

module.exports = { createSalesDeliveryPaymentService };
