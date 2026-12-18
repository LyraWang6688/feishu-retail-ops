'use strict';

const { AFTER_SALES_FULFILLMENT_EXCLUDED } = require('../config/afterSalesStatus');
const { SALES_VOUCHER_PRINT, SALES_VOUCHER_FIELDS } = require('../config/salesVoucherPrint');
const { linkedRecordIds } = require('./v1BitableGateway');

/** 读单元格文本（飞书文本 / 多选 / 查找引用形状都兼容）。 */
function cellText(value) {
  if (Array.isArray(value)) {
    return value.map((x) => {
      if (x == null) return '';
      if (typeof x === 'string' || typeof x === 'number') return String(x);
      if (typeof x === 'object') return String(x.text ?? x.name ?? x.en_name ?? x.enName ?? '');
      return String(x);
    }).join('');
  }
  if (value == null) return '';
  if (typeof value === 'object') return String(value.text ?? value.name ?? value.en_name ?? value.enName ?? '');
  return String(value);
}

function numberValue(value) {
  const n = Number(cellText(value).trim() || value);
  return Number.isFinite(n) ? n : 0;
}

function moneyText(value) { return numberValue(value).toFixed(2); }

function shanghaiDateOf(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  return new Date(n + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function shanghaiTextOf(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  return new Date(n + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function peopleText(value) {
  const list = Array.isArray(value) ? value : (value ? [value] : []);
  const names = list.map((person) => {
    if (person && typeof person === 'object') return String(person.name ?? person.en_name ?? person.enName ?? '').trim();
    return String(person ?? '').trim();
  }).filter(Boolean);
  return names.join('、');
}

function receivedAmountOf(payments) {
  const S = SALES_VOUCHER_PRINT.texts.paymentStatuses;
  let cents = 0;
  for (const p of payments) {
    const s = p.status;
    const a = Math.round(Number(p.amount || 0) * 100);
    if (s === S.paid || s === S.deducted) cents += a;
    else if (s === S.refunded) cents -= a;
  }
  return cents / 100;
}

/**
 * 把一条销售主表记录 + 其明细/收款行变成 [销售凭证] 的纯数据视图。
 * 有效商品 = 排除 已退货/已换货/已赔货 原明细（与已回填历史凭证同一口径）。
 */
function buildSalesVoucherView(entry, detailsById, paymentsById) {
  const fields = entry.fields || {};
  const allDetails = linkedRecordIds(fields[SALES_VOUCHER_FIELDS.salesEntry.salesDetails]).map((id) => detailsById.get(id)).filter(Boolean);
  const activeDetails = allDetails.filter((d) => !AFTER_SALES_FULFILLMENT_EXCLUDED.includes(cellText(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.fulfillmentStatus]).trim()));
  const itemRows = activeDetails.map((d) => ({
    detailRecordId: d.record_id,
    code: cellText(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.itemNo]).trim() || '—',
    category: cellText(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.category]).trim(),
    color: cellText(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.color]).trim(),
    size: cellText(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.size]).trim(),
    actualAmount: numberValue(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.actualAmount]),
    listPrice: numberValue(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.listPrice]),
    tradeType: cellText(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.tradeType]).trim(),
    fulfillmentStatus: cellText(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.fulfillmentStatus]).trim(),
    deliveredAt: numberValue(d.fields?.[SALES_VOUCHER_FIELDS.salesDetail.deliveredAt]),
  }))
  const deliveryTimes = [...new Set(itemRows.map((x) => x.deliveredAt).filter((x) => x > 0))].sort((a, b) => a - b);
  const deliveryText = deliveryTimes.length
    ? shanghaiTextOf(deliveryTimes[deliveryTimes.length - 1])
    : (itemRows.length === 0 ? '—' : SALES_VOUCHER_PRINT.texts.undelivered);

  const linkedPayments = linkedRecordIds(fields[SALES_VOUCHER_FIELDS.salesEntry.paymentRecords]).map((id) => paymentsById.get(id)).filter(Boolean);
  const payments = linkedPayments.map((p) => ({
    method: cellText(p.fields?.[SALES_VOUCHER_FIELDS.paymentRecord.method]).trim(),
    status: cellText(p.fields?.[SALES_VOUCHER_FIELDS.paymentRecord.status]).trim(),
    direction: cellText(p.fields?.[SALES_VOUCHER_FIELDS.paymentRecord.direction]).trim(),
    amount: numberValue(p.fields?.[SALES_VOUCHER_FIELDS.paymentRecord.amount]),
    receivedAt: numberValue(p.fields?.[SALES_VOUCHER_FIELDS.paymentRecord.receivedAt]),
    receivedAtText: shanghaiTextOf(numberValue(p.fields?.[SALES_VOUCHER_FIELDS.paymentRecord.receivedAt])),
  }));

  return {
    recordId: entry.record_id,
    orderNo: cellText(fields[SALES_VOUCHER_FIELDS.salesEntry.orderNo]).trim(),
    recordedAt: numberValue(fields[SALES_VOUCHER_FIELDS.salesEntry.recordedAt]),
    recordedAtText: shanghaiTextOf(numberValue(fields[SALES_VOUCHER_FIELDS.salesEntry.recordedAt])),
    recordedDate: shanghaiDateOf(numberValue(fields[SALES_VOUCHER_FIELDS.salesEntry.recordedAt])),
    deliveryText,
    recorder: peopleText(fields[SALES_VOUCHER_FIELDS.salesEntry.recorder]) || '—',
    items: itemRows,
    itemCount: itemRows.length,
    allDetailsCount: allDetails.length,
    accessoryText: cellText(fields[SALES_VOUCHER_FIELDS.salesEntry.accessory]).trim(),
    accessoryAmount: numberValue(fields[SALES_VOUCHER_FIELDS.salesEntry.accessoryAmount]),
    giftText: cellText(fields[SALES_VOUCHER_FIELDS.salesEntry.gift]).trim(),
    payments,
    receivedAmount: receivedAmountOf(payments),
    dueAmount: numberValue(fields[SALES_VOUCHER_FIELDS.salesEntry.dueAmount]),
    totalAmount: numberValue(fields[SALES_VOUCHER_FIELDS.salesEntry.totalAmount]),
  };
}

function createSalesVoucherService({ gateway, now = () => Date.now(), listLimit } = {}) {
  if (!gateway) throw new Error('SalesVoucherService requires gateway');
  const limit = Number(listLimit || SALES_VOUCHER_PRINT.listLimit);

  async function readAll() {
    const [entries, details, payments] = await Promise.all([
      gateway.listAll('salesEntry'), gateway.listAll('salesDetail'), gateway.listAll('paymentRecord'),
    ]);
    const detailsById = new Map(details.map((r) => [r.record_id, r]));
    const paymentsById = new Map(payments.map((r) => [r.record_id, r]));
    return { entries, detailsById, paymentsById };
  }

  const listOrders = async ({ date = '', q = '' } = {}) => {
    const query = String(q || '').trim().toUpperCase();
    let day = String(date || '').trim();
    if (!query) {
      if (!day) day = shanghaiDateOf(now());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        throw Object.assign(new Error('销售日期格式应为 YYYY-MM-DD'), { statusCode: 400 });
      }
    }
    const { entries, detailsById, paymentsById } = await readAll();
    const all = entries.map((e) => buildSalesVoucherView(e, detailsById, paymentsById))
      .filter((v) => v.orderNo)
      .sort((a, b) => b.recordedAt - a.recordedAt);
    const filtered = query
      ? all.filter((v) => v.orderNo.toUpperCase().includes(query))
      : all.filter((v) => v.recordedDate === day);
    return {
      date: day,
      q: query,
      total: filtered.length,
      orders: filtered.slice(0, limit).map((v) => ({
        recordId: v.recordId, orderNo: v.orderNo, recordedAtText: v.recordedAtText,
        recorder: v.recorder, itemCount: v.itemCount, totalAmount: v.totalAmount,
        receivedAmount: v.receivedAmount, dueAmount: v.dueAmount,
      })),
    };
  };

  const loadVoucher = async ({ recordId = '', orderNo = '' } = {}) => {
    const rid = String(recordId || '').trim();
    const no = String(orderNo || '').trim();
    if (!rid && !no) throw Object.assign(new Error('缺少销售单号'), { statusCode: 400 });
    const { entries, detailsById, paymentsById } = await readAll();
    const entry = rid
      ? entries.find((r) => r.record_id === rid)
      : entries.find((r) => cellText(r.fields?.[SALES_VOUCHER_FIELDS.salesEntry.orderNo]).trim() === no);
    if (!entry) throw Object.assign(new Error('找不到这条销售单'), { statusCode: 404 });
    const view = buildSalesVoucherView(entry, detailsById, paymentsById);
    if (!view.orderNo) throw Object.assign(new Error('这条销售单没有销售单号'), { statusCode: 400 });
    return view;
  };

  return { listOrders, loadVoucher };
}

module.exports = {
  createSalesVoucherService, buildSalesVoucherView, receivedAmountOf,
  cellText, numberValue, shanghaiDateOf, shanghaiTextOf, peopleText, moneyText,
};
