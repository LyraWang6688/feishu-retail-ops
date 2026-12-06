'use strict';

/**
 * 销售趋势聚合（只读纯函数）。
 *
 * 口径与「经营概览」保持一致：这里不重新定义营业额 / 净额 / 退款 / 留存 / 交付，
 * 只把 salesQueryService 已经算好的同一批行按上海自然日分桶。
 */
const { SALES_QUERY } = require('../config/salesQuery');
const { AFTER_SALES_LEDGER } = require('../config/afterSalesLedger');
const { ACCESSORY_SALE } = require('../config/accessorySale');

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const round2 = (value) => Math.round(value * 100) / 100;
const toDate = (value) => {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value);
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return new Date(Number(raw) < 1e12 ? Number(raw) * 1000 : Number(raw));
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
};
const dayOf = (value) => {
  const date = toDate(value);
  return date ? new Date(date.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10) : '';
};
const daysBetween = (from, to) => {
  const out = [];
  const start = toDate(from + 'T00:00:00+08:00');
  const end = toDate(to + 'T00:00:00+08:00');
  if (!start || !end || start > end) return out;
  for (let ms = start.getTime(); ms <= end.getTime(); ms += 24 * 60 * 60 * 1000) {
    out.push(new Date(ms + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10));
  }
  return out;
};
const pointOf = (date) => ({
  date,
  revenue: 0,
  net_revenue: 0,
  refund_amount: 0,
  retained_amount: 0,
  unpaid_amount: 0,
  pending_amount: 0,
  orders: 0,
  accessory_sales: 0,
  delivered_count: 0,
  delivered_amount: 0,
  undelivered_count: 0,
  undelivered_amount: 0,
  returns_orders: 0,
  returns_items: 0,
  returns_refund_amount: 0,
  returns_retained_amount: 0,
  exchanges_orders: 0,
  exchanges_items: 0,
  by_category: [],
  by_type: [],
});
const addCategory = (map, name, key, row) => {
  const label = String(name || '').trim() || SALES_QUERY.unknownGroup;
  if (!map.has(label)) map.set(label, {
    name: label, delivered_count: 0, delivered_amount: 0, undelivered_count: 0, undelivered_amount: 0,
  });
  const bucket = map.get(label);
  bucket[key + '_count'] += 1;
  bucket[key + '_amount'] += Number(row.actual_amount || 0);
};
const categoryList = (map) => [...map.values()]
  .map((item) => ({
    ...item,
    delivered_amount: round2(item.delivered_amount),
    undelivered_amount: round2(item.undelivered_amount),
  }))
  .sort((a, b) => b.delivered_count + b.undelivered_count - (a.delivered_count + a.undelivered_count)
    || a.name.localeCompare(b.name));

const buildSalesTrend = ({
  from,
  to,
  payments = [],
  refundRows = [],
  retainedRows = [],
  unpaidRows = [],
  pendingRows = [],
  orders = [],
  deliveredRows = [],
  reservedRows = [],
  afterSalesRows = [],
} = {}) => {
  const days = daysBetween(from, to);
  const buckets = new Map(days.map((date) => [date, pointOf(date)]));
  const get = (value) => buckets.get(dayOf(value)) || null;

  for (const row of payments) {
    const point = get(row.received_at);
    if (point) point.revenue += Number(row.amount || 0);
  }
  for (const row of refundRows) {
    const point = get(row.received_at);
    if (point) point.refund_amount += Number(row.amount || 0);
  }
  for (const row of retainedRows) {
    const point = get(row.received_at);
    if (point) point.retained_amount += Number(row.amount || 0);
  }
  for (const row of unpaidRows) {
    const point = get(row.created_at);
    if (point) point.unpaid_amount += Number(row.amount || 0);
  }
  for (const row of pendingRows) {
    const point = get(row.created_at);
    if (point) point.pending_amount += Number(row.amount || 0);
  }
  for (const order of orders) {
    const point = get(order.recorded_at);
    if (!point) continue;
    point.orders += 1;
    point.accessory_sales += Number(order.accessory_amount || 0);
  }
  // 独立配品销售的收款在 payments 里，但没有关联销售单；与经营概览的 accessory_sales 同口径。
  const accessoryReceiptPrefix = `${ACCESSORY_SALE.receiptPrefix}-`;
  for (const row of payments) {
    if (row.sales_entry_record_id) continue;
    if (!String(row.receipt_id || '').startsWith(accessoryReceiptPrefix)) continue;
    const point = get(row.received_at);
    if (point) point.accessory_sales += Number(row.amount || 0);
  }
  for (const row of deliveredRows) {
    const point = get(row.delivered_at ?? row.sold_at ?? row.recorded_at);
    if (point) {
      point.delivered_count += 1;
      point.delivered_amount += Number(row.actual_amount || 0);
    }
  }
  for (const row of reservedRows) {
    const point = get(row.sold_at ?? row.recorded_at);
    if (point) {
      point.undelivered_count += 1;
      point.undelivered_amount += Number(row.actual_amount || 0);
    }
  }
  for (const row of afterSalesRows) {
    const point = get(row.completed_at);
    if (!point) continue;
    if (row.action === SALES_QUERY.returnType) {
      point.returns_items += 1;
      if (row.money?.action === AFTER_SALES_LEDGER.moneyAction.refund) point.returns_refund_amount += Number(row.money.amount || 0);
      if (row.money?.action === AFTER_SALES_LEDGER.moneyAction.retained) point.returns_retained_amount += Number(row.money.amount || 0);
    }
    if (row.action === SALES_QUERY.exchangeType) point.exchanges_items += 1;
  }
  // 售后订单数按 order_no 去重（售后流水可能同一单多条）。
  const returnOrderByDay = new Map();
  const exchangeOrderByDay = new Map();
  for (const row of afterSalesRows) {
    const day = dayOf(row.completed_at);
    if (!day || !buckets.has(day)) continue;
    if (row.action === SALES_QUERY.returnType && row.order_no) {
      if (!returnOrderByDay.has(day)) returnOrderByDay.set(day, new Set());
      returnOrderByDay.get(day).add(row.order_no);
    }
    if (row.action === SALES_QUERY.exchangeType && row.order_no) {
      if (!exchangeOrderByDay.has(day)) exchangeOrderByDay.set(day, new Set());
      exchangeOrderByDay.get(day).add(row.order_no);
    }
  }
  for (const [day, set] of returnOrderByDay) buckets.get(day).returns_orders = set.size;
  for (const [day, set] of exchangeOrderByDay) buckets.get(day).exchanges_orders = set.size;

  // 品类 / 类别：沿用经营概览的「已交付按交付日、预定未交付按销售日」口径。
  for (const point of buckets.values()) {
    const categories = new Map();
    const types = new Map();
    for (const row of deliveredRows) {
      if (dayOf(row.delivered_at ?? row.sold_at ?? row.recorded_at) !== point.date) continue;
      addCategory(categories, row.category_type, 'delivered', row);
      addCategory(types, row.category_name, 'delivered', row);
    }
    for (const row of reservedRows) {
      if (dayOf(row.sold_at ?? row.recorded_at) !== point.date) continue;
      addCategory(categories, row.category_type, 'undelivered', row);
      addCategory(types, row.category_name, 'undelivered', row);
    }
    point.by_category = categoryList(categories);
    point.by_type = categoryList(types);
    point.net_revenue = round2(point.revenue - point.refund_amount);
    point.revenue = round2(point.revenue);
    point.refund_amount = round2(point.refund_amount);
    point.retained_amount = round2(point.retained_amount);
    point.unpaid_amount = round2(point.unpaid_amount);
    point.pending_amount = round2(point.pending_amount);
    point.accessory_sales = round2(point.accessory_sales);
    point.delivered_amount = round2(point.delivered_amount);
    point.undelivered_amount = round2(point.undelivered_amount);
    point.returns_refund_amount = round2(point.returns_refund_amount);
    point.returns_retained_amount = round2(point.returns_retained_amount);
  }
  return { granularity: 'day', points: [...buckets.values()] };
};

module.exports = { buildSalesTrend, dayOf, daysBetween, round2 };
