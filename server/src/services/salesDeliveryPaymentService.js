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
const { UNPAID_PAYMENT_STATUS, DELIVERY_PAYMENT, DELIVERY_ROWS } = require('../config/salesDeliveryPage');
const { createSalesDeliveryRowAppender } = require('./salesDeliveryRowAppender');
const { logWarn } = require('../utils/logger');
const cents = (value) => Math.round(Number(value) * 100);
const E = DELIVERY_PAYMENT.errors;

const createSalesDeliveryPaymentService = ({ gateway, payments, store, now = Date.now, rowAppender = null } = {}) => {
  if (!gateway || !payments || !store) throw new Error('SalesDeliveryPaymentService requires gateway/payments/store');
  let queue = Promise.resolve();
  let rowAppenderInstance = rowAppender;
  const rowAppenderOf = () => {
    if (!rowAppenderInstance) rowAppenderInstance = createSalesDeliveryRowAppender({ gateway });
    return rowAppenderInstance;
  };

  const pay = async (input = {}) => {
    const requestId = String(input.requestId || '');
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error(E.badRequestId);
    const salesEntryRecordId = String(input.salesEntryRecordId || '').trim();
    if (!salesEntryRecordId) throw new Error(E.missingOrder);
    // 2026-12-09：收款行可以**一行都没有**（= 只加配品、一分钱不收）；有行则每行金额必须 > 0。
    const entries = (Array.isArray(input.payments) ? input.payments : []).map((row) => ({
      method: String(row?.method || '').trim(),
      amount: Number(row?.amount),
    }));
    for (const entry of entries) {
      if (!Number.isFinite(entry.amount) || entry.amount <= 0 || Math.abs(cents(entry.amount) - entry.amount * 100) > 1e-6) {
        throw new Error(E.badAmount);
      }
      if (!entry.method) throw new Error(E.missingMethod);
    }
    const accessoryRows = Array.isArray(input.accessoryRows) ? input.accessoryRows : [];
    const giftRows = Array.isArray(input.giftRows) ? input.giftRows : [];
    if (!entries.length && !accessoryRows.length && !giftRows.length) throw new Error(E.missingMethod);
    const totalCents = entries.reduce((sum, entry) => sum + cents(entry.amount), 0);
    const operatorOpenId = String(input.operatorOpenId || '').trim();
    const fingerprint = JSON.stringify([salesEntryRecordId, entries, operatorOpenId, accessoryRows, giftRows]);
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

      // 配品/赠品先校验（配品金额必须 > 0）——校验不过就不该动钱。
      const appender = rowAppenderOf();
      const accessories = appender.normalizeAccessoryRows(accessoryRows);
      const gifts = appender.normalizeGiftRows(giftRows);
      const accessoryTotal = Math.round(accessories.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
      const accessoryCents = cents(accessoryTotal);

      const paymentFields = gateway.table('paymentRecord').fields;
      const pendingRows = (await payments.recordsForSale(salesEntryRecordId)).filter((record) =>
        textValue(record.fields?.[paymentFields.status]) === UNPAID_PAYMENT_STATUS);
      if (pendingRows.length > 1) throw new Error(E.multiplePending);
      const pendingRow = pendingRows[0] || null;
      const pendingAmount = pendingRow ? Number(textValue(pendingRow.fields?.[paymentFields.amount])) : 0;
      if (pendingRow && (!Number.isFinite(pendingAmount) || pendingAmount <= 0)) throw new Error(E.badPendingAmount);
      if (!pendingRow && !accessoryCents) throw new Error(E.noPending);

      // 应收 = 原未收 + 配品总额；收款合计 ≤ 应收（差额留未收）。
      const receivableCents = (pendingRow ? cents(pendingAmount) : 0) + accessoryCents;
      if (totalCents > receivableCents) throw new Error(DELIVERY_ROWS.errors.overReceivable(receivableCents / 100));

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

      // ① 先把「未收」抬到应收（有就抬高；没有就建一条）——配品行要挂在这条 S 交易明细上。
      let unpaidRecordId = pendingRow?.record_id || '';
      if (pendingRow && accessoryCents) {
        await gateway.update('paymentRecord', unpaidRecordId, { amount: receivableCents / 100 });
      }
      if (!unpaidRecordId) {
        const created = await gateway.create('paymentRecord', {
          salesEntry: relation(salesEntryRecordId), amount: receivableCents / 100,
          status: UNPAID_PAYMENT_STATUS, tradeDirection: DELIVERY_ROWS.tradeDirection.income,
        });
        unpaidRecordId = String(created?.recordId || created?.record_id || '');
        if (!unpaidRecordId) throw new Error(E.noPending);
      }

      // ② 追加配品/赠品（失败只 warn：不能因为赠品没写进去就把收到的钱退回去）。
      let rowsError = '';
      if (accessories.length || gifts.length) {
        try {
          await appender.appendForSale({
            salesEntryRecordId, orderNo: textValue(order.fields?.[entryFields.orderNo]),
            accessoryRows: accessories, giftRows: gifts,
            paymentRecordId: unpaidRecordId, taskId: `${taskId}:rows`, operatorOpenId,
          });
        } catch (error) {
          rowsError = String(error?.message || error);
          logWarn('sales.payment.rows.failed', {
            sales_entry_record_id: salesEntryRecordId, error: rowsError,
          });
        }
      }

      // ③ 收款核销：第 1 行走那条「未收行」，其余新建；差额另建一条未收。
      const written = [];
      for (let index = 0; index < resolved.length; index += 1) {
        const row = resolved[index];
        if (index === 0) {
          if (Math.abs(cents(row.amount) - cents(receivableCents / 100)) > 1e-6) {
            await gateway.update('paymentRecord', unpaidRecordId, { amount: row.amount });
          }
          if (row.isVoucher) {
            await gateway.update('paymentRecord', unpaidRecordId, {
              status: DELIVERY_PAYMENT.platformPendingStatus,
              ...(row.methodRecordId ? { method: relation(row.methodRecordId) } : {}),
            });
            written.push({ recordId: unpaidRecordId, amount: row.amount, method: row.method, status: DELIVERY_PAYMENT.platformPendingStatus });
          } else {
            await payments.collectPendingReceipt(unpaidRecordId, {
              salesEntryRecordId, amount: row.amount, method: row.method, receivedAt: now(),
            });
            written.push({ recordId: unpaidRecordId, amount: row.amount, method: row.method, status: DELIVERY_PAYMENT.paidStatus });
          }
        } else {
          const created = await payments.record({ salesEntryRecordId, method: row.method, amount: row.amount, receivedAt: now() });
          if (row.isVoucher && created.recordId) {
            await gateway.update('paymentRecord', created.recordId, { status: DELIVERY_PAYMENT.platformPendingStatus });
          }
          written.push({ recordId: created.recordId, amount: row.amount, method: row.method, status: row.isVoucher ? DELIVERY_PAYMENT.platformPendingStatus : DELIVERY_PAYMENT.paidStatus });
        }
      }

      // ④ 差额（应收 − 已收）留一条未收；等于 0 就不留。
      const remainderCents = Math.max(0, receivableCents - totalCents);
      let remainderRecordId = '';
      if (remainderCents > 0) {
        const created = await gateway.create('paymentRecord', {
          salesEntry: relation(salesEntryRecordId), amount: remainderCents / 100,
          status: UNPAID_PAYMENT_STATUS, tradeDirection: DELIVERY_ROWS.tradeDirection.income,
        });
        remainderRecordId = String(created?.recordId || created?.record_id || '');
      }

      const result = {
        recordId: written[0]?.recordId || '',
        pendingAmount: remainderCents / 100,
        status: written[0]?.status || (remainderCents > 0 ? UNPAID_PAYMENT_STATUS : DELIVERY_PAYMENT.paidStatus),
        written,
        accessory_total: accessoryTotal,
        remainder_record_id: remainderRecordId,
        rows_error: rowsError,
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
