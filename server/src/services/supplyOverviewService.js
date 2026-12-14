'use strict';

/**
 * 「供应分析 → 供应总览」只读聚合（2026-12-05 业务负责人确认）。
 *
 * 四个指标（金额 + 数量）：
 *   总采购 = 采购增加；净采购 = 采购增加 − 采购减少
 *   总销售 = 销售减少；净销售 = 销售减少 − 销售增加
 *
 * 口径：
 *   · 采购按到货日（金额在验收时才有）；
 *   · 销售按交付日；
 *   · 退货按退货发生月，不回冲原单月。
 *
 * 数据源：
 *   · 数量：库存流水四行为（movements 的四个编码），手工调整/状态调整不算；
 *   · 金额：采购主表 / P交易明细 / 销售明细 / S交易明细（退款单独列）。
 *
 * 纯读：不写任何表。
 */
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { SUPPLY_OVERVIEW } = require('../config/supplyOverview');
const { SUPPLIER_BALANCE } = require('../config/supplierBalance');
const {
  MOVEMENT_PURCHASE_INCREASE,
  MOVEMENT_PURCHASE_DECREASE,
  MOVEMENT_SALE_DECREASE,
  MOVEMENT_SALE_INCREASE,
} = require('./inventory/movements');
const { textValue } = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { readConfigTable } = require('./mirror/configRead');
const { createPageReadPolicy } = require('./pageReadPolicy');
const { CRITICAL_READ_RETRY } = require('../config/gatewayReadRetry');

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86400000;
const SHANGHAI_TZ = 'Asia/Shanghai';

const pad2 = (value) => String(value).padStart(2, '0');
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const num = (value) => {
  const parsed = Number(textValue(value).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
};
const toDate = (value) => {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const raw = typeof value === 'number' ? value : textValue(value).trim();
  if (raw === '') return null;
  const timestamp = typeof raw === 'number' || /^\d{10,13}$/.test(raw) ? Number(raw) : null;
  const date = timestamp === null ? new Date(raw) : new Date(timestamp < 1e12 ? timestamp * 1000 : timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
};
const partsOf = (ms) => {
  const date = new Date(ms + SHANGHAI_OFFSET_MS);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate(), day: date.getUTCDay() };
};
const dayKeyOf = (ms) => new Date(ms + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
const localMsOf = (y, m, d) => Date.UTC(y, m - 1, d) - SHANGHAI_OFFSET_MS;
const dayMsOf = (key) => {
  const [y, m, d] = String(key).split('-').map(Number);
  return localMsOf(y, m, d);
};
const isDayKey = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
const addDaysKey = (key, days) => dayKeyOf(dayMsOf(key) + days * DAY_MS);
const addMonthsKey = (key, months) => {
  const { y, m } = partsOf(dayMsOf(key));
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${pad2((index % 12) + 1)}-01`;
};
const startOfWeekKey = (key) => {
  const ms = dayMsOf(key);
  const { day } = partsOf(ms);
  return dayKeyOf(ms - ((day + 6) % 7) * DAY_MS);
};
const startOfMonthKey = (key) => `${key.slice(0, 7)}-01`;
const startOfQuarterKey = (key) => {
  const { y, m } = partsOf(dayMsOf(key));
  const startMonth = Math.floor((m - 1) / 3) * 3 + 1;
  return `${y}-${pad2(startMonth)}-01`;
};
const isoWeekKey = (key) => {
  const date = new Date(dayMsOf(key) + SHANGHAI_OFFSET_MS);
  const cursor = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = (cursor.getUTCDay() + 6) % 7;
  cursor.setUTCDate(cursor.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(cursor.getUTCFullYear(), 0, 4));
  const firstDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDay + 3);
  const week = 1 + Math.round((cursor - firstThursday) / (7 * DAY_MS));
  return `${cursor.getUTCFullYear()}-W${pad2(week)}`;
};
const bucketStartKey = (key, granularity) => {
  if (granularity === 'day') return key;
  if (granularity === 'week') return startOfWeekKey(key);
  if (granularity === 'month') return startOfMonthKey(key);
  if (granularity === 'quarter') return startOfQuarterKey(key);
  return `${key.slice(0, 4)}-01-01`;
};
const nextBucketKey = (key, granularity) => {
  if (granularity === 'day') return addDaysKey(key, 1);
  if (granularity === 'week') return addDaysKey(key, 7);
  if (granularity === 'month') return addMonthsKey(key, 1);
  if (granularity === 'quarter') return addMonthsKey(key, 3);
  return `${Number(key.slice(0, 4)) + 1}-01-01`;
};
const bucketKeyOf = (key, granularity) => {
  if (granularity === 'day') return key;
  if (granularity === 'week') return isoWeekKey(key);
  if (granularity === 'month') return key.slice(0, 7);
  if (granularity === 'quarter') {
    const { y, m } = partsOf(dayMsOf(key));
    return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
  }
  return key.slice(0, 4);
};
const bucketLabelOf = (startKey, nextKey, granularity) => {
  if (granularity === 'day') return startKey.slice(5);
  if (granularity === 'week') return `${startKey.slice(5)}~${dayKeyOf(dayMsOf(nextKey) - DAY_MS).slice(5)}`;
  if (granularity === 'month') return startKey.slice(0, 7);
  if (granularity === 'quarter') return bucketKeyOf(startKey, 'quarter').replace('-', ' ');
  return startKey.slice(0, 4);
};

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });
const blankMetric = () => ({ amount: 0, qty: 0 });
const blankSide = () => ({ gross: blankMetric(), return: blankMetric(), net: blankMetric() });
const blankPair = () => ({ purchase: blankSide(), sales: blankSide() });
const anyMetric = (side) => side.gross.amount || side.gross.qty || side.return.amount || side.return.qty;
const finalizePair = (pair) => {
  for (const key of ['purchase', 'sales']) {
    pair[key].net.amount = round2(pair[key].gross.amount - pair[key].return.amount);
    pair[key].net.qty = pair[key].gross.qty - pair[key].return.qty;
  }
  return pair;
};
const sumInto = (target, source) => {
  for (const side of ['purchase', 'sales']) {
    for (const kind of ['gross', 'return']) {
      target[side][kind].amount = round2(target[side][kind].amount + source[side][kind].amount);
      target[side][kind].qty += source[side][kind].qty;
    }
  }
};

const createSupplyOverviewService = ({
  gateway,
  config = SUPPLY_OVERVIEW,
  now = () => new Date(),
  pageReadPolicy,
  loadConfig,
} = {}) => {
  if (!gateway) throw new Error('SupplyOverviewService requires gateway');
  const pageRead = pageReadPolicy || createPageReadPolicy();
  const configLoader = loadConfig || ((tableKey, fields, loader) => readConfigTable({
    gateway, tableKey, fields, loader,
  }));
  const nowMs = () => {
    const value = typeof now === 'function' ? now() : now;
    return value instanceof Date ? value.getTime() : Number(value) || Date.now();
  };

  const fieldName = (tableKey, semanticKey) => {
    const table = V1_BITABLE_SCHEMA.tables[tableKey] || {};
    if (table.fields && table.fields[semanticKey]) return table.fields[semanticKey];
    const readOnly = table.readOnlyFields && table.readOnlyFields[semanticKey];
    return readOnly && readOnly.name ? readOnly.name : '';
  };
  const fieldsOf = (tableKey, keys) => [...new Set(keys.map((key) => fieldName(tableKey, key)).filter(Boolean))];
  const readPage = (label, tableKey, fields) => pageRead.read(label, () => gateway.listAll(tableKey, {
    fieldNames: fields, retry: false,
  }));

  const resolveRange = ({ granularity, from, to }) => {
    const gran = config.granularities.find((item) => item.key === granularity);
    if (!gran) throw badRequest(config.texts.granularityInvalid);
    const today = dayKeyOf(nowMs());
    let fromKey = String(from || '').trim();
    let toKey = String(to || '').trim();
    if (!fromKey && !toKey) {
      const { y } = partsOf(dayMsOf(today));
      if (gran.unit === 'day') fromKey = addDaysKey(today, -(gran.defaultCount - 1));
      else if (gran.unit === 'week') fromKey = addDaysKey(startOfWeekKey(today), -(gran.defaultCount - 1) * 7);
      else if (gran.unit === 'month') fromKey = addMonthsKey(startOfMonthKey(today), -(gran.defaultCount - 1));
      else if (gran.unit === 'quarter') fromKey = addMonthsKey(startOfQuarterKey(today), -(gran.defaultCount - 1) * 3);
      else fromKey = `${y - gran.defaultCount + 1}-01-01`;
      toKey = today;
    }
    if (!isDayKey(fromKey) || !isDayKey(toKey) || fromKey > toKey
      || !Number.isFinite(dayMsOf(fromKey)) || !Number.isFinite(dayMsOf(toKey))) {
      throw badRequest(config.texts.invalidRange);
    }
    const days = Math.floor((dayMsOf(toKey) - dayMsOf(fromKey)) / DAY_MS) + 1;
    if (days > config.maxRangeDays) throw badRequest(config.texts.rangeTooLarge);
    return { granularity, from: fromKey, to: toKey, days };
  };

  const buildBuckets = (range) => {
    const startKey = bucketStartKey(range.from, range.granularity);
    const endExclusive = dayMsOf(range.to) + DAY_MS;
    const buckets = [];
    let cursor = startKey;
    while (dayMsOf(cursor) < endExclusive) {
      const next = nextBucketKey(cursor, range.granularity);
      const startMs = dayMsOf(cursor);
      const endMs = dayMsOf(next);
      const key = bucketKeyOf(cursor, range.granularity);
      buckets.push({
        key,
        label: bucketLabelOf(cursor, next, range.granularity),
        start: cursor,
        end: dayKeyOf(endMs - DAY_MS),
        partial: nowMs() >= startMs && nowMs() < endMs,
        ...blankPair(),
      });
      cursor = next;
      if (buckets.length > config.maxBuckets) throw badRequest(config.texts.rangeTooLarge);
    }
    return buckets;
  };

  const getOverview = async ({ granularity = config.defaultGranularity, from = '', to = '' } = {}) => {
    const range = resolveRange({ granularity, from, to });
    const buckets = buildBuckets(range);
    const bucketMap = new Map(buckets.map((bucket) => [bucket.key, bucket]));
    const rangeFromMs = dayMsOf(range.from);
    const rangeToExclusive = dayMsOf(range.to) + DAY_MS;
    const unknownSupplier = config.labels.unknownSupplier;
    const supplierMap = new Map();
    const ensureSupplier = (rawName) => {
      const name = String(rawName || '').trim() || unknownSupplier;
      if (!supplierMap.has(name)) supplierMap.set(name, { key: name, name, ...blankPair() });
      return supplierMap.get(name);
    };
    const bucketFor = (ms) => {
      if (!Number.isFinite(ms) || ms < rangeFromMs || ms >= rangeToExclusive) return null;
      return bucketMap.get(bucketKeyOf(dayKeyOf(ms), range.granularity)) || null;
    };
    const add = (ms, side, kind, amount, qty, supplierName) => {
      const bucket = bucketFor(ms);
      if (!bucket) return;
      const supplier = ensureSupplier(supplierName);
      for (const target of [bucket, supplier]) {
        target[side][kind].amount = round2(target[side][kind].amount + (Number(amount) || 0));
        target[side][kind].qty += Number(qty) || 0;
      }
    };

    const behaviorFields = fieldsOf('behavior', ['code', 'name']);
    const productFields = fieldsOf('product', ['supplier']);
    const supplierFields = fieldsOf('supplier', ['name']);
    const batchFields = fieldsOf('purchaseOrderBatch', [
      'batchNo', 'behavior', 'supplier', 'arrivalDate', 'actualQuantity', 'actualAmount', 'quantity', 'createdAt',
    ]);
    const txFields = { ...V1_BITABLE_SCHEMA.tables.paymentTransaction.fields, ...SUPPLIER_BALANCE.transactionFields };
    const txReadFields = [...new Set([
      txFields.batchNo, txFields.supplierName, txFields.tradeDate, txFields.behavior, txFields.goodsAmount,
    ].filter(Boolean))];
    const salesFields = fieldsOf('salesDetail', [
      'deliveredAt', 'soldAt', 'actualAmount', 'fulfillmentStatus', 'recordId', 'product', 'size', 'salesEntry',
    ]);
    const ledgerFields = fieldsOf('inventoryLedger', [
      'quantityChange', 'behavior', 'ledgerCreatedAt', 'purchaseBatch', 'salesDetail', 'product', 'size',
    ]);
    const refundFields = fieldsOf('paymentRecord', ['tradeDirection', 'amount', 'receivedAt', 'createdAt', 'status']);

    const [behaviorRows, productRows, supplierRows, batchRows, txRows, salesRows, ledgerRows, refundRows] = await Promise.all([
      configLoader('behavior', behaviorFields, () => gateway.listAll('behavior', { fieldNames: behaviorFields, retry: CRITICAL_READ_RETRY })),
      configLoader('product', productFields, () => gateway.listAll('product', { fieldNames: productFields, retry: CRITICAL_READ_RETRY })),
      configLoader('supplier', supplierFields, () => gateway.listAll('supplier', { fieldNames: supplierFields, retry: CRITICAL_READ_RETRY })),
      readPage('purchase_batches', 'purchaseOrderBatch', batchFields),
      readPage('purchase_transactions', 'paymentTransaction', txReadFields),
      readPage('sales_details', 'salesDetail', salesFields),
      readPage('inventory_ledger', 'inventoryLedger', ledgerFields),
      readPage('payment_records', 'paymentRecord', refundFields),
    ]);

    const behaviorCodeById = new Map();
    for (const row of behaviorRows || []) {
      const fields = row.fields || {};
      behaviorCodeById.set(row.record_id, textValue(fields[fieldName('behavior', 'code')]).trim());
    }
    const supplierNameById = new Map((supplierRows || []).map((row) => [
      row.record_id,
      textValue((row.fields || {})[fieldName('supplier', 'name')]).trim(),
    ]));
    const productSupplier = new Map();
    for (const row of productRows || []) {
      const supplierIds = strictLinkedRecordIds((row.fields || {})[fieldName('product', 'supplier')]);
      productSupplier.set(row.record_id, supplierIds.length ? (supplierNameById.get(supplierIds[0]) || '') : '');
    }
    const supplierOfProduct = (productId) => productSupplier.get(String(productId || '')) || '';

    const batchFieldsMap = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;
    const batchById = new Map();
    let docPurchaseInQty = 0;
    let docPurchaseReturnQty = 0;
    let docPurchaseUnknown = 0;
    for (const row of batchRows || []) {
      const fields = row.fields || {};
      const behaviorIds = strictLinkedRecordIds(fields[batchFieldsMap.behavior]);
      const code = behaviorCodeById.get(behaviorIds[0] || '') || '';
      const supplier = textValue(fields[batchFieldsMap.supplier]).trim();
      const amount = num(fields[batchFieldsMap.actualAmount]);
      const actualQty = num(fields[batchFieldsMap.actualQuantity]);
      const entryQty = num(fields[batchFieldsMap.quantity]);
      const arrival = toDate(fields[batchFieldsMap.arrivalDate]);
      const createdAt = toDate(fields[batchFieldsMap.createdAt]);
      batchById.set(row.record_id, { code, supplier, amount, actualQty, entryQty, arrival, createdAt });
      if (code === config.purchaseBehaviors.inbound) {
        docPurchaseInQty += actualQty;
        if (!supplier) docPurchaseUnknown += 1;
      }
      if (code === config.purchaseBehaviors.return) docPurchaseReturnQty += entryQty;
    }

    const txByBatch = new Map();
    for (const row of txRows || []) {
      const fields = row.fields || {};
      const batchIds = strictLinkedRecordIds(fields[txFields.batchNo]);
      const batchId = batchIds[0] || '';
      if (!batchId) continue;
      const behavior = textValue(fields[txFields.behavior]).trim();
      const amount = num(fields[txFields.goodsAmount]);
      const date = toDate(fields[txFields.tradeDate]);
      const supplier = textValue(fields[txFields.supplierName]).trim();
      const existing = txByBatch.get(batchId);
      if (existing) {
        existing.amount = round2(existing.amount + amount);
        if (!existing.supplier) existing.supplier = supplier;
        if (!existing.date) existing.date = date;
      } else {
        txByBatch.set(batchId, { behavior, amount, date, supplier });
      }
    }

    const salesFieldsMap = V1_BITABLE_SCHEMA.tables.salesDetail.fields;
    const returnedByKey = new Map();
    let docSalesGrossQty = 0;
    let docSalesReturnQty = 0;
    let salesUnknownSupplierQty = 0;
    for (const row of salesRows || []) {
      const fields = row.fields || {};
      const status = textValue(fields[salesFieldsMap.fulfillmentStatus]).trim();
      const delivered = status.includes(config.statuses.delivered);
      const returned = status.includes(config.statuses.returned);
      if (!delivered && !returned) continue;
      const recordId = textValue(fields[salesFieldsMap.recordId]).trim();
      const productIds = strictLinkedRecordIds(fields[salesFieldsMap.product]);
      const productId = recordId || productIds[0] || '';
      const supplier = supplierOfProduct(productId);
      const amount = num(fields[salesFieldsMap.actualAmount]);
      const date = toDate(fields[salesFieldsMap.deliveredAt]) || toDate(fields[salesFieldsMap.soldAt]);
      const entryIds = strictLinkedRecordIds(fields[salesFieldsMap.salesEntry]);
      const sizeIds = strictLinkedRecordIds(fields[salesFieldsMap.size]);
      const key = `${entryIds[0] || ''}|${productId}|${sizeIds[0] || ''}`;
      docSalesGrossQty += 1;
      if (returned) {
        docSalesReturnQty += 1;
        returnedByKey.set(key, { amount, supplier });
      }
      if (!supplier) salesUnknownSupplierQty += 1;
      add(date ? date.getTime() : NaN, 'sales', 'gross', amount, 0, supplier);
    }

    const ledgerFieldsMap = V1_BITABLE_SCHEMA.tables.inventoryLedger.fields;
    let ledgerPurchaseInQty = 0;
    let ledgerPurchaseReturnQty = 0;
    let ledgerSalesGrossQty = 0;
    let ledgerSalesReturnQty = 0;
    let unmatchedSalesReturns = 0;
    let ledgerUnknownSupplierQty = 0;
    for (const row of ledgerRows || []) {
      const fields = row.fields || {};
      const behaviorIds = strictLinkedRecordIds(fields[ledgerFieldsMap.behavior]);
      const code = behaviorCodeById.get(behaviorIds[0] || '') || '';
      const qty = Math.abs(num(fields[ledgerFieldsMap.quantityChange]));
      const ms = (toDate(fields[ledgerFieldsMap.ledgerCreatedAt]) || new Date(0)).getTime();
      const batchIds = strictLinkedRecordIds(fields[ledgerFieldsMap.purchaseBatch]);
      const productIds = strictLinkedRecordIds(fields[ledgerFieldsMap.product]);
      const productSupplierName = supplierOfProduct(productIds[0]);
      let supplier = productSupplierName;
      if (code === MOVEMENT_PURCHASE_INCREASE || code === MOVEMENT_PURCHASE_DECREASE) {
        const batchId = batchIds[0] || '';
        supplier = (batchById.get(batchId)?.supplier)
          || (txByBatch.get(batchId)?.supplier)
          || productSupplierName
          || '';
      }
      if (!supplier) ledgerUnknownSupplierQty += 1;
      if (code === MOVEMENT_PURCHASE_INCREASE) {
        ledgerPurchaseInQty += qty;
        add(ms, 'purchase', 'gross', 0, qty, supplier);
      } else if (code === MOVEMENT_PURCHASE_DECREASE) {
        ledgerPurchaseReturnQty += qty;
        add(ms, 'purchase', 'return', 0, qty, supplier);
      } else if (code === MOVEMENT_SALE_DECREASE) {
        ledgerSalesGrossQty += qty;
        add(ms, 'sales', 'gross', 0, qty, supplier);
      } else if (code === MOVEMENT_SALE_INCREASE) {
        ledgerSalesReturnQty += qty;
        const entryIds = strictLinkedRecordIds(fields[ledgerFieldsMap.salesDetail]);
        const sizeIds = strictLinkedRecordIds(fields[ledgerFieldsMap.size]);
        const key = `${entryIds[0] || ''}|${productIds[0] || ''}|${sizeIds[0] || ''}`;
        const detail = returnedByKey.get(key);
        if (detail) {
          add(ms, 'sales', 'return', detail.amount, qty, detail.supplier || supplier);
        } else {
          unmatchedSalesReturns += 1;
          add(ms, 'sales', 'return', 0, qty, supplier);
        }
      }
    }

    // 采购金额：入库按到货日；退货按 P交易 交易日（退货发生月），缺失时退回批次报货日。
    for (const batch of batchById.values()) {
      if (batch.code === config.purchaseBehaviors.inbound) {
        add((batch.arrival || batch.createdAt || new Date(0)).getTime(), 'purchase', 'gross', batch.amount, 0, batch.supplier);
      }
    }
    const txBatchesWithReturn = new Set();
    for (const [batchId, tx] of txByBatch.entries()) {
      if (!tx.behavior.includes(config.transactionReturnText)) continue;
      txBatchesWithReturn.add(batchId);
      add((tx.date || new Date(0)).getTime(), 'purchase', 'return', tx.amount, 0, tx.supplier);
    }
    for (const [batchId, batch] of batchById.entries()) {
      if (batch.code !== config.purchaseBehaviors.return || txBatchesWithReturn.has(batchId)) continue;
      add((batch.createdAt || new Date(0)).getTime(), 'purchase', 'return', batch.amount, 0, batch.supplier);
    }

    let refundAmount = 0;
    let refundCount = 0;
    const refundFieldsMap = V1_BITABLE_SCHEMA.tables.paymentRecord.fields;
    for (const row of refundRows || []) {
      const fields = row.fields || {};
      const direction = textValue(fields[refundFieldsMap.tradeDirection]).trim();
      if (!direction.includes(config.refundDirection)) continue;
      const ms = (toDate(fields[refundFieldsMap.receivedAt]) || toDate(fields[refundFieldsMap.createdAt]) || new Date(0)).getTime();
      if (ms < rangeFromMs || ms >= rangeToExclusive) continue;
      refundAmount = round2(refundAmount + num(fields[refundFieldsMap.amount]));
      refundCount += 1;
    }

    for (const bucket of buckets) finalizePair(bucket);
    const totals = { ...blankPair() };
    for (const bucket of buckets) sumInto(totals, bucket);
    finalizePair(totals);

    const suppliers = [...supplierMap.values()]
      .filter((supplier) => anyMetric(supplier.purchase) || anyMetric(supplier.sales))
      .map((supplier) => {
        finalizePair(supplier);
        supplier.ratio = supplier.purchase.net.amount
          ? round2(supplier.sales.net.amount / supplier.purchase.net.amount)
          : null;
        return supplier;
      })
      .sort((left, right) => right.purchase.net.amount - left.purchase.net.amount
        || right.sales.net.amount - left.sales.net.amount
        || left.name.localeCompare(right.name, 'zh-CN'));

    const labels = config.reconciliationLabels;
    const reconciliation = [
      { key: 'purchase_gross_qty', label: labels.purchaseGrossQty, doc_qty: docPurchaseInQty, ledger_qty: ledgerPurchaseInQty },
      { key: 'purchase_return_qty', label: labels.purchaseReturnQty, doc_qty: docPurchaseReturnQty, ledger_qty: ledgerPurchaseReturnQty },
      { key: 'sales_gross_qty', label: labels.salesGrossQty, doc_qty: docSalesGrossQty, ledger_qty: ledgerSalesGrossQty },
      { key: 'sales_return_qty', label: labels.salesReturnQty, doc_qty: docSalesReturnQty, ledger_qty: ledgerSalesReturnQty },
    ].map((row) => ({ ...row, diff: row.doc_qty - row.ledger_qty, ok: row.doc_qty === row.ledger_qty }));

    return {
      asOf: new Date(nowMs()).toISOString(),
      range: { ...range, label: config.granularities.find((item) => item.key === range.granularity)?.label || range.granularity },
      buckets,
      totals,
      suppliers,
      refunds: { amount: refundAmount, count: refundCount },
      reconciliation: {
        ok: reconciliation.every((row) => row.ok),
        rows: reconciliation,
      },
      missing: {
        purchase_unknown_supplier: docPurchaseUnknown,
        sales_unknown_supplier: salesUnknownSupplierQty,
        ledger_unknown_supplier: ledgerUnknownSupplierQty,
        unmatched_sales_returns: unmatchedSalesReturns,
      },
    };
  };

  return { getOverview };
};

module.exports = {
  createSupplyOverviewService,
  __private: {
    dayKeyOf, dayMsOf, bucketKeyOf, bucketStartKey, nextBucketKey, isoWeekKey,
  },
};
