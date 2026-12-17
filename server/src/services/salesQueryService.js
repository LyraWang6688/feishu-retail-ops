'use strict';

const { createSalesDeliveryReadService } = require('./salesDeliveryReadService');
const { createAfterSalesLedgerReadService } = require('./afterSalesLedgerReadService');
const { SALES_QUERY } = require('../config/salesQuery');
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

/** 2026-12-17：销售数量按交易类型分桶（count/amount，金额按实际金额汇总）。 */
const sumTradeTypeBuckets = (rows, bucketsByTradeType) => {
  const out = {};
  for (const key of Object.values(bucketsByTradeType)) out[key] = { count: 0, amount: 0 };
  for (const row of rows || []) {
    const key = bucketsByTradeType[String(row.trade_type || '').trim()];
    if (!key) continue;
    out[key].count += 1;
    out[key].amount += Number(row.actual_amount || 0);
  }
  for (const bucket of Object.values(out)) bucket.amount = Math.round(bucket.amount * 100) / 100;
  return out;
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
    const isDelivered = (row) => row.fulfillment_status === SALES_QUERY.deliveredStatus;
    const isUndelivered = (row) => row.fulfillment_status === SALES_QUERY.undeliveredStatus;
    const dayOf = (value) => {
      const date = toDate(value);
      return date ? dayKey(date) : '';
    };
    // ⭐ 2026-12-03：已交付按**交付日**（预订在交付那天）；旧调用/旧替身没有 delivered_details 时退回销售日。
    // 2026-12-16：即使 delivered_details 由过滤读失败后的整表兜底返回，也在这里再筛一次交付日。
    const deliveredSource = Array.isArray(data.delivered_details)
      ? data.delivered_details.filter((row) => inRange(row.delivered_at, fromText, toText))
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

    // ⭐ 2026-12-10（业务负责人）：「预定拿走」= 预定明细里**交付日**落在区间的那些。
    //   口径：按交付日筛（预定时间可能更早）；已交付 / 已退货都算（拿走过就算，退货的标一下）。
    //   ⚠️ 用 deliveredSource（交付日区间读，含已退货），不是 deliveredRows（它只留"已交付"）。
    const preorderTakenRows = deliveredSource
      .filter((row) => String(row.trade_type || '').trim() === SALES_QUERY.preorderTradeType)
      .filter((row) => row.delivered_at != null)
      .sort((left, right) => Number(right.delivered_at || 0) - Number(left.delivered_at || 0));
    const preorderTaken = {
      count: preorderTakenRows.length,
      amount: sumAmount(preorderTakenRows),
      rows: preorderTakenRows.slice(0, SALES_QUERY.defaultOrderLimit).map((row) => ({
        record_id: row.record_id || '',
        order_no: row.order_no || '',
        number: row.number || row.product || '',
        color: row.color || '',
        size: row.size == null ? '' : row.size,
        amount: Number(row.actual_amount || 0),
        sold_at: row.sold_at ?? null,
        delivered_at: row.delivered_at ?? null,
        status: row.fulfillment_status || '',
      })),
    };

    // ⭐ 2026-12-10：售后情况**只认「售后流水」**（删掉旧算法兜底）。
    //   为什么删：历史已按单补齐（35 行 / 33 单，主表 27 张有售后单 0 缺失）；
    //   两套口径会打架（单数/金额算法不同），而且兜底是静默的 —— 页面看不出用的是哪套。
    //   读失败 ⇒ 不再猜数字：returns/exchanges 为 0，并返回 unavailable 让页面明说。
    let afterSalesRows = [];
    let afterSalesUnavailable = false;
    if (ledgerReader) {
      try {
        afterSalesRows = await ledgerReader.listByCompletedAt({ from: fromText, to: toText, today });
      } catch (error) {
        afterSalesUnavailable = true;
        logWarn('workbench.sales.after_sales.ledger_read_failed', {
          from: fromText, to: toText, error: String(error?.message || error).slice(0, 200),
        });
      }
    } else {
      afterSalesUnavailable = true;
    }
    const ledgerReturns = afterSalesRows.filter((row) => row.action === SALES_QUERY.returnType);
    const ledgerExchanges = afterSalesRows.filter((row) => row.action === SALES_QUERY.exchangeType);
    const sumMoney = (rows, action) => round2(rows
      .filter((row) => row.money?.action === action)
      .reduce((sum, row) => sum + Number(row.money?.amount || 0), 0));
    const returns = {
      orders: new Set(ledgerReturns.map((row) => row.order_no).filter(Boolean)).size,
      items: ledgerReturns.length,
      refund_amount: sumMoney(ledgerReturns, AFTER_SALES_LEDGER.moneyAction.refund),
      retained_amount: sumMoney(ledgerReturns, AFTER_SALES_LEDGER.moneyAction.retained),
    };
    const exchanges = {
      orders: new Set(ledgerExchanges.map((row) => row.order_no).filter(Boolean)).size,
      items: ledgerExchanges.length,
    };

    // 2026-12-17（业务负责人）：销售数量改成「已交付 / 未交付 / 退货区」三个框。
    // 已交付里：现货/预定/换货；未交付里：预定/换货 — 都按销售明细的交易类型分。
    // 退货区只剩退货，数量沿用售后流水的退货件数；金额用退款金额（退货对应金额）。
    const volume_breakdown = {
      delivered: sumTradeTypeBuckets(deliveredRows, {
        [SALES_QUERY.spotTradeType]: 'spot',
        [SALES_QUERY.preorderTradeType]: 'prepaid',
        [SALES_QUERY.exchangeTradeType]: 'exchange',
      }),
      undelivered: sumTradeTypeBuckets(reservedRows, {
        [SALES_QUERY.preorderTradeType]: 'prepaid',
        [SALES_QUERY.exchangeTradeType]: 'exchange',
      }),
      returns: { count: returns.items, amount: returns.refund_amount },
    };

    const productId = String(productRecordId || '').trim();
    const ordersInRange = (data.orders || [])
      .filter((order) => inRange(order.recorded_at, fromText, toText));
    // 货品筛选只裁「销售明细」订单列表；概览的 summary 不按货品筛选。
    // 销售明细按货品筛选时，保留包含该货品的整张订单（订单头与全部明细都不裁剪）。
    // 只认 recordId：同货号/同编号的重复记录只有 recordId 能区分；number 不参与过滤。
    const listedOrdersInRange = ordersInRange.filter((order) => !productId || (order.details || []).some(
      (detail) => detail.product_record_id === productId,
    ));
    // 2026-12-16：概览「其中包括配品销售」直接读「配品销售」表，只认关联交易明细属于营业总额同一批
    // 收款（收付日在区间 + 已收款/待平台结算）的行金额；不再用主表配品总额/收据前缀两套日期口径。
    const revenuePaymentIds = new Set(payments.map((payment) => String(payment.record_id || '')));
    const accessorySalesAmount = round2((data.accessory_sale_rows || [])
      .filter((row) => revenuePaymentIds.has(String(row.payment_record_id || '')))
      .reduce((sum, row) => sum + Number(row.amount || 0), 0));
    const orders = listedOrdersInRange
      .sort((a, b) => (toDate(b.recorded_at)?.getTime() || 0) - (toDate(a.recorded_at)?.getTime() || 0))
      .slice(0, SALES_QUERY.defaultOrderLimit)
      .map((order) => ({
        order_no: order.order_no,
        recorded_at: order.recorded_at,
        total_amount: order.payable_amount,
        gift: order.gift || '',
        // 2026-12-10：主表备注透传给共用订单卡（只读展示）。
        remark: order.remark || '',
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
        after_sales: { returns, exchanges, unavailable: afterSalesUnavailable },
        volume_breakdown,
        preorder_taken: preorderTaken,
        after_sales_rows: afterSalesRows,
        by_category: groupDetails('category_type'),
        by_type: groupDetails('category_name'),
      },
      orders,
    };
  };

  return { getSalesQuery };
};

module.exports = { createSalesQueryService };
