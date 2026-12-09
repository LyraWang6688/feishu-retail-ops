'use strict';

/**
 * 「差额落未收款」—— **唯一实现**（2026-12-09）。
 *
 * 规则原来散在：确认单 `syncPending`、交割单付款、资金页 `_confirm`（只有"新建"半边）。
 * 本文件先收口**事后**那两处（确认单 / 交割单）；资金页接入另开一刀（要逐单对比）。
 *
 * 口径：
 *   已收 = 本单收款行里，状态**不属于** {未收款, 已退款, 已留存} 的金额合计
 *   未收 = max(0, 应收 − 已收)
 *   · 已有一条「未收款」行 ⇒ 改成 未收
 *   · 没有、且有欠款 ⇒ 新建一条
 *   · 多于一条「未收款」 ⇒ 报错（绝不猜）
 */
const text = (value) => {
  // 飞书单选/文本读回来可能是 ['未收款']（字符串数组）或 [{ text: '未收款' }]，两种都认。
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'string' ? item : (item && (item.text ?? item.name)) || '')).join('').trim();
  if (value && typeof value === 'object') return String(value.text ?? value.name ?? '').trim();
  return String(value ?? '').trim();
};

/** 读本单收款行并算好「已收 / 未收合计 / 未收行」（只读）。 */
const readPaymentTotals = async ({ gateway, salesEntryRecordId, statuses } = {}) => {
  if (!statuses || !statuses.unpaid) throw new Error('readPaymentTotals requires statuses');
  const pf = gateway.table('paymentRecord').fields;
  const rows = (await gateway.listAll('paymentRecord')) || [];
  const entryId = String(salesEntryRecordId || '').trim();
  const mine = rows.filter((row) => {
    const cell = row?.fields?.[pf.salesEntry];
    const ids = Array.isArray(cell) ? cell.flatMap((item) => (Array.isArray(item?.record_ids) ? item.record_ids : [])) : [];
    return ids.includes(entryId);
  });
  const statusOf = (row) => text(row.fields?.[pf.status]);
  const amountOf = (row) => Number(text(row.fields?.[pf.amount]) || 0);
  const unpaidRows = mine.filter((row) => statusOf(row) === statuses.unpaid);
  const excluded = new Set([statuses.unpaid, statuses.refunded, statuses.retained]);
  const paid = mine.filter((row) => !excluded.has(statusOf(row))).reduce((sum, row) => sum + amountOf(row), 0);
  const unpaidAmount = unpaidRows.reduce((sum, row) => sum + amountOf(row), 0);
  return { rows: mine, unpaidRows, paid: Math.round(paid * 100) / 100, unpaidAmount: Math.round(unpaidAmount * 100) / 100 };
};

/**
 * @param {object} input
 * @param {number} input.receivable 本单**整单应收**（= 已收 + 应有未收）
 * @returns {Promise<{recordId:string, amount:number, created:boolean, paid:number}>}
 */
const syncUnpaidRow = async ({
  gateway, salesEntryRecordId, receivable = 0,
  statuses,
  tradeDirection,
  multiplePendingError,
  correlation = {},
} = {}) => {
  if (!statuses || !statuses.unpaid) throw new Error('syncUnpaidRow requires statuses');
  if (!tradeDirection || !multiplePendingError) throw new Error('syncUnpaidRow requires tradeDirection/multiplePendingError');
  if (!gateway) throw new Error('syncUnpaidRow requires gateway');
  const entryId = String(salesEntryRecordId || '').trim();
  if (!entryId) throw new Error('syncUnpaidRow requires salesEntryRecordId');
  const totals = await readPaymentTotals({ gateway, salesEntryRecordId: entryId, statuses });
  if (totals.unpaidRows.length > 1) throw new Error(multiplePendingError);
  const owed = Math.max(0, Math.round((Number(receivable || 0) - totals.paid) * 100) / 100);
  if (totals.unpaidRows.length === 1) {
    await gateway.update('paymentRecord', totals.unpaidRows[0].record_id, { amount: owed }, { correlation });
    return { recordId: totals.unpaidRows[0].record_id, amount: owed, created: false, paid: totals.paid };
  }
  if (owed > 0) {
    const created = await gateway.create('paymentRecord', {
      salesEntry: [entryId], amount: owed, status: statuses.unpaid, tradeDirection,
    }, { correlation });
    return { recordId: String(created?.recordId || created?.record_id || ''), amount: owed, created: true, paid: totals.paid };
  }
  return { recordId: '', amount: 0, created: false, paid: totals.paid };
};

module.exports = { syncUnpaidRow, readPaymentTotals };
