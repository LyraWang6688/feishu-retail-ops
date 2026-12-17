'use strict';

/**
 * 裸扫码页「货品表现」只读取数（2026-12-17）。
 *
 * 一个数据模型，两种 subject：
 *   · product：/r/{productRecordId} → 单个货品；
 *   · group：/g/{groupId} → 货品组的关联货品 recordId 去重后再汇总。
 * 渲染层只认 `{ metrics, sizeSales }`，不看 subjectType。
 *
 * ⚠️ 必须 fresh：货品信息里的公式字段刚改完时，本地镜像可能还是旧结果；
 *    this.gateway.getFresh / listByFilterFresh 绕开镜像直读飞书（只读）。
 */
const { SCAN_PRODUCT_PERFORMANCE: P } = require('../config/scanProductPerformance');
const { textValue } = require('./v1BitableGateway');

const missingValue = (value) => value === null || value === undefined || value === '';
const numeric = (value) => {
  if (missingValue(value)) return null;
  const n = Number(String(textValue(value)).replace(/[,\s¥￥]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const roundMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

/** 单品：直接读「货品信息」现有公式字段（不重算）。 */
const metricsFromProductFields = (fields = {}) => {
  const out = {};
  for (const spec of P.metrics) {
    if (spec.format === 'profit') out[spec.key] = textValue(fields[spec.field]).trim();
    else if (spec.format === 'number') out[spec.key] = numeric(fields[spec.field]);
    else out[spec.key] = numeric(fields[spec.field]) ?? 0;
  }
  return out;
};

const deriveProfit = (cost, sales) => {
  if (cost === 0 && sales === 0) return '';
  if (cost > sales) return P.profit.loss;
  if (cost < sales) return P.profit.gain;
  return P.profit.even;
};

/** 货品组：可加的四个指标求和；盈亏判断/盈亏平衡数按汇总值同规则派生。 */
const groupMetricsFromFieldSets = (fieldSets, groupPrice) => {
  const out = {};
  for (const spec of P.metrics) {
    if (spec.groupAggregate === 'sum') {
      out[spec.key] = roundMoney(fieldSets.reduce((sum, fields) => sum + (numeric(fields[spec.field]) ?? 0), 0));
    }
  }
  out.profitJudgement = deriveProfit(out.cumulativeCost, out.cumulativeSales);
  const price = Number(groupPrice);
  out.breakEvenQuantity = Number.isFinite(price) && price > 0
    ? out.cumulativeCost / price : null;
  return out;
};

const sizeSort = (a, b) => {
  if (a.size === P.ledger.missingSize && b.size !== P.ledger.missingSize) return 1;
  if (b.size === P.ledger.missingSize && a.size !== P.ledger.missingSize) return -1;
  return String(a.size).localeCompare(String(b.size), 'zh-CN', { numeric: true });
};

/** 库存流水按 record ID 聚合：Σ销售减少 − Σ销售增加，按尺码输出。 */
const summarizeSizeSales = (records, productRecordIds = []) => {
  const wanted = new Set(productRecordIds.map((id) => String(id)));
  const bySize = new Map();
  for (const record of records || []) {
    const fields = record?.fields || {};
    const rid = textValue(fields[P.ledger.recordIdField]).trim();
    if (wanted.size && !wanted.has(rid)) continue;
    const behavior = textValue(fields[P.ledger.behaviorField]).trim();
    if (behavior !== P.ledger.saleOut && behavior !== P.ledger.saleReturn) continue;
    const size = textValue(fields[P.ledger.sizeField]).trim() || P.ledger.missingSize;
    const qty = numeric(fields[P.ledger.quantityField]) ?? 0;
    const current = bySize.get(size) || { size, quantity: 0 };
    current.quantity += behavior === P.ledger.saleOut ? qty : -qty;
    bySize.set(size, current);
  }
  return [...bySize.values()].sort(sizeSort);
};

const escapeFilterText = (value) => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

const createScanProductPerformanceService = ({ gateway } = {}) => {
  if (!gateway) throw new Error('ScanProductPerformanceService requires gateway');

  const fieldNames = [P.ledger.recordIdField, P.ledger.sizeField, P.ledger.behaviorField, P.ledger.quantityField];

  const readProduct = async (recordId) => {
    const reader = gateway.getFresh || gateway.get;
    return reader.call(gateway, 'product', recordId);
  };

  const readLedgerRows = async (ids) => {
    if (typeof gateway.listByFilterFresh === 'function') {
      const groups = await Promise.all(ids.map((id) => gateway.listByFilterFresh(
        'inventoryLedger',
        `CurrentValue.[${P.ledger.recordIdField}]="${escapeFilterText(id)}"`,
        { fieldNames },
      )));
      return groups.flat();
    }
    const reader = gateway.listAllFresh || gateway.listAll;
    const rows = await reader.call(gateway, 'inventoryLedger', { fieldNames });
    const wanted = new Set(ids.map(String));
    return (rows || []).filter((row) => wanted.has(textValue(row?.fields?.[P.ledger.recordIdField]).trim()));
  };

  const getForProduct = async (productRecordId) => {
    const id = String(productRecordId || '').trim();
    if (!id) return null;
    const record = await readProduct(id);
    if (!record?.fields) return null;
    const metrics = metricsFromProductFields(record.fields);
    const ledger = await readLedgerRows([id]);
    return { metrics, sizeSales: summarizeSizeSales(ledger, [id]) };
  };

  const getForGroup = async (group) => {
    const ids = [...new Set((group?.members || []).map((member) => String(member.recordId || '').trim()).filter(Boolean))];
    if (!ids.length) return null;
    const records = await Promise.all(ids.map((id) => readProduct(id)));
    const fieldSets = records.filter((record) => record?.fields).map((record) => record.fields);
    if (!fieldSets.length) return null;
    const metrics = groupMetricsFromFieldSets(fieldSets, group?.price);
    const ledger = await readLedgerRows(ids);
    return { metrics, sizeSales: summarizeSizeSales(ledger, ids) };
  };

  return { getForProduct, getForGroup };
};

module.exports = {
  createScanProductPerformanceService,
  metricsFromProductFields,
  groupMetricsFromFieldSets,
  summarizeSizeSales,
  deriveProfit,
};