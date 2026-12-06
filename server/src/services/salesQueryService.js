'use strict';

const { createSalesDeliveryReadService } = require('./salesDeliveryReadService');
const { createAfterSalesLedgerReadService } = require('./afterSalesLedgerReadService');
const { SALES_QUERY } = require('../config/salesQuery');
const { buildSalesTrend } = require('./salesTrendService');
const { ACCESSORY_SALE } = require('../config/accessorySale');
const { AFTER_SALES_LEDGER } = require('../config/afterSalesLedger');
const { logWarn } = require('../utils/logger');

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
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
const dayKey = (date) => new Date(date.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
const todayKey = (now = new Date()) => dayKey(now);
const inRange = (value, from, to) => {
  const date = toDate(value);
  if (!date) return false;
  const key = dayKey(date);
  return key >= from && key <= to;
};

const createSalesQueryService = ({ gateway, deliveryRead, afterSalesLedgerRead, now = () => new Date() } = {}) => {
  if (!gateway && !deliveryRead) throw new Error('SalesQueryService requires gateway');
  const reader = deliveryRead || createSalesDeliveryReadService({ gateway });
  let ledgerReader = afterSalesLedgerRead || null;
  if (!ledgerReader) {
    try {
      if (gateway?.table?.('afterSalesLedger')?.tableId) ledgerReader = createAfterSalesLedgerReadService({ gateway });
    } catch (error) {
      ledgerReader = null;
    }
  }

  const getSalesQuery = async ({ from = '', to = '', productRecordId = '' } = {}) => {
    const today = todayKey(toDate(now()) || new Date());
    const fromText = String(from || today).trim();
    const toText = String(to || today).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromText) || !/^\d{4}-\d{2}-\d{2}$/.test(toText) || fromText > toText) {
      const error = new Error(SALES_QUERY.invalidRangeMessage);
      error.statusCode = 400;
      throw error;
    }
    const data = await reader.listDeliveryData({ query: true, from: fromText, to: toText });
    const payments = (data.all_payments || []).filter((row) => (
      SALES_QUERY.paymentStatuses.includes(row.status)
      && row.received_at != null
      && inRange(row.received_at, fromText, toText)
    ));
    const methodMap = new Map();
    for (const payment of payments) {
      const method = payment.method || SALES_QUERY.unknownMethod;
      const bucket = methodMap.get(method) || { amount: 0, count: 0 };
      bucket.amount += Number(payment.amount || 0);
      bucket.count += 1;
      methodMap.set(method, bucket);
    }
    const paymentMethods = [...methodMap.entries()]
      .map(([method, bucket]) => ({ method, amount: Math.round(bucket.amount * 100) / 100, count: bucket.count }))
      .sort((a, b) => b.amount - a.amount || a.method.localeCompare(b.method));
    const revenue = Math.round(paymentMethods.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
    const pendingMap = new Map();
    for (const payment of data.all_payments || []) {
      if (payment.status !== SALES_QUERY.pendingStatus || payment.received_at != null) continue;
      if (!inRange(payment.created_at, fromText, toText)) continue;
      const method = payment.method || SALES_QUERY.unknownMethod;
      const bucket = pendingMap.get(method) || { amount: 0, count: 0 };
      bucket.amount += Number(payment.amount || 0);
      bucket.count += 1;
      pendingMap.set(method, bucket);
    }
    const pendingMethods = [...pendingMap.entries()]
      .map(([method, bucket]) => ({ method, amount: Math.round(bucket.amount * 100) / 100, count: bucket.count }))
      .sort((a, b) => b.amount - a.amount || a.method.localeCompare(b.method));

    // ⭐ 2026-12-03（业务负责人）：销售金额卡改成「净额 = 营业总额 − 退款」；
    //   留存款只做说明（钱没退，已含在净额里）；未收款 / 无收付日的待结算只提示「未计入」。
    //   ⚠️ 这些行本来就不在 `payments`（营业总额）里，必须从 all_payments 按各自日期单独取。
    const round2 = (value) => Math.round(value * 100) / 100;
    const sumRows = (rows) => round2(rows.reduce((sum, row) => sum + Number(row.amount || 0), 0));
    const allRows = data.all_payments || [];
    const refundRows = allRows.filter((row) => row.status === SALES_QUERY.refundStatus
      && row.received_at != null && inRange(row.received_at, fromText, toText));
    const retainedRows = allRows.filter((row) => row.status === SALES_QUERY.retainedStatus
      && row.received_at != null && inRange(row.received_at, fromText, toText));
    const unpaidRows = allRows.filter((row) => row.status === SALES_QUERY.unpaidStatus
      && row.created_at != null && inRange(row.created_at, fromText, toText));
    const refundAmount = sumRows(refundRows);
    const netRevenue = round2(revenue - refundAmount);
    const retained = { amount: sumRows(retainedRows), count: retainedRows.length };
    const unpaid = { amount: sumRows(unpaidRows), count: unpaidRows.length };
    const pending = {
      amount: round2(pendingMethods.reduce((sum, item) => sum + Number(item.amount || 0), 0)),
      count: pendingMethods.reduce((sum, item) => sum + Number(item.count || 0), 0),
    };

    const allDetailRows = Array.isArray(data.all_details)
      ? data.all_details
      : (data.orders || []).flatMap((order) => (order.details || []).map((detail) => ({
        ...detail, recorded_at: order.recorded_at, order_no: order.order_no,
      })));
    const afterSalesDetails = Array.isArray(data.after_sales_details) ? data.after_sales_details : [];
    const isDelivered = (row) => row.fulfillment_status === SALES_QUERY.deliveredStatus;
    const isUndelivered = (row) => row.fulfillment_status === SALES_QUERY.undeliveredStatus;
    const dayOf = (value) => {
      const date = toDate(value);
      return date ? dayKey(date) : '';
    };
    // ⭐ 2026-12-03：已交付按**交付日**（预订单落在交付那天）；旧调用/旧替身没有 delivered_details 时退回销售日。
    const deliveredSource = Array.isArray(data.delivered_details)
      ? data.delivered_details
      : allDetailRows.filter(isDelivered)
        .filter((row) => inRange(row.sold_at ?? row.recorded_at, fromText, toText));
    const deliveredRows = deliveredSource.filter(isDelivered);
    // 预定未交付 = 销售日在区间、且没有交付日。
    const reservedRows = allDetailRows.filter((row) => isUndelivered(row)
      && row.delivered_at == null && inRange(row.sold_at ?? row.recorded_at, fromText, toText));
    // 换货补发：订单售后类型含「换货」，且这一行的销售日 ≠ 录单日（换货新行）。
    const exchangeRows = deliveredRows.filter((row) => (Array.isArray(row.order_after_sales_type)
      ? row.order_after_sales_type : []).includes(SALES_QUERY.exchangeType)
      && dayOf(row.sold_at) !== dayOf(row.order_recorded_at));
    const emptyBucket = (name) => ({ name, delivered_count: 0, undelivered_count: 0, delivered_amount: 0, undelivered_amount: 0 });
    const groupDetails = (key) => {
      const map = new Map();
      const add = (row, bucketKey) => {
        const name = String(row[key] || '').trim() || SALES_QUERY.unknownGroup;
        if (!map.has(name)) map.set(name, emptyBucket(name));
        const bucket = map.get(name);
        bucket[bucketKey + '_count'] += 1;
        bucket[bucketKey + '_amount'] += Number(row.actual_amount || 0);
      };
      for (const row of deliveredRows) add(row, 'delivered');
      for (const row of reservedRows) add(row, 'undelivered');
      return [...map.values()]
        .map((item) => ({
          ...item,
          delivered_amount: Math.round(item.delivered_amount * 100) / 100,
          undelivered_amount: Math.round(item.undelivered_amount * 100) / 100,
        }))
        .sort((a, b) => b.delivered_count + b.undelivered_count - (a.delivered_count + a.undelivered_count)
          || a.name.localeCompare(b.name));
    };
    const sumAmount = (rows) => Math.round(rows.reduce((sum, row) => sum + Number(row.actual_amount || 0), 0) * 100) / 100;
    const delivered = { count: deliveredRows.length, amount: sumAmount(deliveredRows), exchange_count: exchangeRows.length };
    const undelivered = { count: reservedRows.length, amount: sumAmount(reservedRows) };

    // ⭐ 2026-12-03：售后情况（只做总数）。
    const orderTypeById = new Map();
    for (const row of [...deliveredRows, ...afterSalesDetails]) {
      if (row.order_id && Array.isArray(row.order_after_sales_type)) {
        orderTypeById.set(row.order_id, row.order_after_sales_type);
      }
    }
    const typeOf = (orderId) => orderTypeById.get(orderId) || [];
    const returnOrders = new Set();
    const returnItems = [];
    const moneyOrderIds = new Set([...refundRows, ...retainedRows]
      .map((row) => row.sales_entry_record_id));
    for (const row of afterSalesDetails) {
      if (row.fulfillment_status !== SALES_QUERY.returnedFulfillment) continue;
      if (!moneyOrderIds.has(row.order_id)) continue;
      if (!typeOf(row.order_id).includes(SALES_QUERY.returnType)) continue;
      returnOrders.add(row.order_id);
      returnItems.push(row);
    }
    const moneyOfOrder = (rows, orderIds) => round2(rows
      .filter((row) => orderIds.has(row.sales_entry_record_id))
      .reduce((sum, row) => sum + Number(row.amount || 0), 0));
    let returns = {
      orders: returnOrders.size,
      items: returnItems.length,
      refund_amount: moneyOfOrder(refundRows, returnOrders),
      retained_amount: moneyOfOrder(retainedRows, returnOrders),
    };
    const exchangeOrders = new Set(exchangeRows.map((row) => row.order_id).filter(Boolean));
    let exchanges = { orders: exchangeOrders.size, items: exchangeRows.length };

    // 售后流水按「售后完成日」取明细；读不到/空表时保留上面的旧汇总兜底。
    let afterSalesRows = [];
    if (ledgerReader) {
      try {
        afterSalesRows = await ledgerReader.listByCompletedAt({ from: fromText, to: toText, today });
      } catch (error) {
        logWarn('workbench.sales.after_sales.ledger_read_failed', {
          from: fromText, to: toText, error: String(error?.message || error).slice(0, 200),
        });
      }
    }
    if (afterSalesRows.length) {
      const ledgerReturns = afterSalesRows.filter((row) => row.action === SALES_QUERY.returnType);
      const ledgerExchanges = afterSalesRows.filter((row) => row.action === SALES_QUERY.exchangeType);
      const sumMoney = (rows, action) => round2(rows
        .filter((row) => row.money?.action === action)
        .reduce((sum, row) => sum + Number(row.money?.amount || 0), 0));
      returns = {
        orders: new Set(ledgerReturns.map((row) => row.order_no).filter(Boolean)).size,
        items: ledgerReturns.length,
        refund_amount: sumMoney(ledgerReturns, AFTER_SALES_LEDGER.moneyAction.refund),
        retained_amount: sumMoney(ledgerReturns, AFTER_SALES_LEDGER.moneyAction.retained),
      };
      exchanges = {
        orders: new Set(ledgerExchanges.map((row) => row.order_no).filter(Boolean)).size,
        items: ledgerExchanges.length,
      };
    }

    const productId = String(productRecordId || '').trim();
    const ordersInRange = (data.orders || [])
      .filter((order) => inRange(order.recorded_at, fromText, toText))
      // 销售明细按货品筛选时，保留包含该货品的整张订单（订单头与全部明细都不裁剪）。
      // 只认 recordId：同货号/同编号的重复记录只有 recordId 能区分；number 不参与过滤。
      .filter((order) => !productId || (order.details || []).some(
        (detail) => detail.product_record_id === productId,
      ));
    const bundledAccessoryAmount = ordersInRange.reduce((sum, order) => sum + Number(order.accessory_amount || 0), 0);
    const accessoryReceiptPrefix = `${ACCESSORY_SALE.receiptPrefix}-`;
    const standaloneAccessoryAmount = payments
      .filter((payment) => !payment.sales_entry_record_id
        && String(payment.receipt_id || '').startsWith(accessoryReceiptPrefix))
      .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const accessorySalesAmount = Math.round((bundledAccessoryAmount + standaloneAccessoryAmount) * 100) / 100;
    const trend = buildSalesTrend({
      from: fromText, to: toText,
      payments, refundRows, retainedRows, unpaidRows,
      pendingRows: allRows.filter((row) => row.status === SALES_QUERY.pendingStatus && row.received_at == null),
      orders: ordersInRange, deliveredRows, reservedRows, afterSalesRows,
    });
    const orders = ordersInRange
      .sort((a, b) => (toDate(b.recorded_at)?.getTime() || 0) - (toDate(a.recorded_at)?.getTime() || 0))
      .slice(0, SALES_QUERY.defaultOrderLimit)
      .map((order) => ({
        order_no: order.order_no,
        recorded_at: order.recorded_at,
        total_amount: order.payable_amount,
        gift: order.gift || '',
        // 2026-11-25：卡片第二行「录单人 / 售后人」——只做透传，不参与任何统计口径。
        sender: order.sender || '',
        after_sales_by: order.after_sales_by || '',
        after_sales_type: Array.isArray(order.after_sales_type) ? order.after_sales_type : [],
        accessory: order.accessory || '',
        accessory_amount: Number(order.accessory_amount || 0),
        payments: (order.payments || []).map((payment) => ({
          method: payment.method,
          amount: Number(payment.amount || 0),
          status: payment.status,
          trade_direction: payment.trade_direction || '',
        })),
        details: (order.details || []).map((detail) => ({
          number: detail.number || detail.product || '',
          color: detail.color || '',
          delisted: detail.delisted === true,
          size: detail.size,
          actual_amount: Number(detail.actual_amount || 0),
          fulfillment_status: detail.fulfillment_status || '',
          trade_type: detail.trade_type || '',
          trade_type_label: detail.trade_type_label || '',
          delivered_at: detail.delivered_at ?? null,
        })),
      }));

    return {
      range: { from: fromText, to: toText },
      summary: {
        revenue,
        net_revenue: netRevenue,
        refund_amount: refundAmount,
        retained,
        unpaid,
        pending,
        accessory_sales: { amount: accessorySalesAmount },
        payment_methods: paymentMethods,
        pending_methods: pendingMethods,
        delivered,
        undelivered,
        after_sales: { returns, exchanges },
        after_sales_rows: afterSalesRows,
        by_category: groupDetails('category_type'),
        by_type: groupDetails('category_name'),
      },
      orders,
      trend,
    };
  };

  return { getSalesQuery };
};

module.exports = { createSalesQueryService };
