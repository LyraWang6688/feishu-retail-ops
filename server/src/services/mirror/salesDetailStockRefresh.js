'use strict';

/**
 * 2027-01-02：销售明细「库存数量」是飞书公式字段（COUNTIF 实时库存）。
 * 验收/退换货/库存调整写入实时库存后，飞书公式可能晚算；镜像只回读一次容易把 0 写进去，
 * 钱货交割页就会显示「库存不足」。这里按镜像里的实时库存行数算出期望值，
 * 回读销售明细并检查「库存数量」是否已跟上；没跟上就小间隔重试，仍没跟上交 pending 后台补刷。
 */
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { MIRROR_FORMULA_SYNC } = require('../../config/mirrorFormulaSync');
const { textValue } = require('../v1BitableGateway');
const { strictLinkedRecordIds } = require('../strictLinkIds');
const { mirrorRefreshRecord } = require('./writeThrough');

const defaultSleep = (ms) => (ms > 0 ? new Promise((resolve) => { setTimeout(resolve, ms); }) : Promise.resolve());
const salesFields = () => V1_BITABLE_SCHEMA.tables?.salesDetail?.fields || {};
const liveFields = () => V1_BITABLE_SCHEMA.tables?.liveInventory?.fields || {};
const trimmed = (value) => textValue(value).trim();

const productIdOfSalesDetail = (row) => {
  const fields = salesFields();
  const f = row?.fields || {};
  const linked = strictLinkedRecordIds(f[fields.product]);
  if (linked.length) return linked[0];
  return trimmed(f[fields.recordId]);
};

const productIdOfLive = (row) => {
  const fields = liveFields();
  const f = row?.fields || {};
  const linked = strictLinkedRecordIds(f[fields.product]);
  if (linked.length) return linked[0];
  return trimmed(f[fields.recordId]);
};

const sizeOfRow = (row, fields) => trimmed((row?.fields || {})[fields.size]);

/** 实时库存行按「货品 record_id + 尺码」计数（= 销售明细「库存数量」公式的期望值）。 */
const expectedStockByProductSize = (liveRows = []) => {
  const fields = liveFields();
  const map = new Map();
  for (const row of liveRows || []) {
    const productId = productIdOfLive(row);
    const size = sizeOfRow(row, fields);
    if (!productId || !size) continue;
    const key = `${productId}|${size}`;
    map.set(key, (map.get(key) || 0) + 1);
  }
  return map;
};

const expectedStockOf = (salesRow, expectedMap) => {
  const productId = productIdOfSalesDetail(salesRow);
  const size = sizeOfRow(salesRow, salesFields());
  if (!productId || !size || !expectedMap) return null;
  return expectedMap.get(`${productId}|${size}`) || 0;
};

const actualStockOf = (salesRow) => {
  const fields = salesFields();
  const raw = trimmed((salesRow?.fields || {})[fields.stockQuantity]);
  if (raw === '') return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
};

const isSalesDetailStockSettled = (salesRow, expectedMap) => {
  const expected = expectedStockOf(salesRow, expectedMap);
  if (expected === null) return true;
  return actualStockOf(salesRow) === expected;
};

/** 从镜像销售明细里找出受影响货品的记录，作为实时库存 pending 的 followUpRecords。 */
const followUpRecordsForProducts = ({ mirror, productIds = [] } = {}) => {
  const wanted = new Set((productIds || []).map((id) => String(id || '').trim()).filter(Boolean));
  if (!wanted.size || !mirror || typeof mirror.listAll !== 'function') return [];
  const rows = mirror.listAll('salesDetail') || [];
  return rows
    .filter((row) => wanted.has(productIdOfSalesDetail(row)))
    .map((row) => ({ tableKey: 'salesDetail', recordId: row.record_id }));
};

/**
 * 回读销售明细并等待「库存数量」公式与实时库存行数一致；返回已稳定 / 仍待补的明细 id。
 */
const settleSalesDetailStockMirror = async ({
  gateway, recordIds = [], deps = {},
} = {}) => {
  const ids = [...new Set((recordIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) return { doneIds: [], pendingIds: [] };
  if (process.env.NODE_ENV !== 'production') return { doneIds: ids, pendingIds: [] };
  let mirror = null;
  try {
    mirror = typeof deps.getMirror === 'function' ? deps.getMirror() : require('../mirror').getMirror();
  } catch (_) { mirror = null; }
  if (!mirror || typeof mirror.get !== 'function') return { doneIds: ids, pendingIds: [] };
  const refreshRecord = deps.mirrorRefreshRecord || mirrorRefreshRecord;
  const sync = deps.formulaSync || MIRROR_FORMULA_SYNC;
  const attempts = Math.max(1, Number(sync?.maxAttempts) || 1);
  const delayMs = Math.max(0, Number(sync?.delayMs) || 0);
  const sleep = deps.sleep || defaultSleep;
  let settled = new Set();
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const expectedMap = expectedStockByProductSize(
      typeof mirror.listAll === 'function' ? (mirror.listAll('liveInventory') || []) : [],
    );
    const pendingIds = ids.filter((id) => !settled.has(id));
    for (const id of pendingIds) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await refreshRecord(gateway, 'salesDetail', id);
      } catch (_) { /* 下面按镜像内容判是否已跟上 */ }
      const row = mirror.get('salesDetail', id) || null;
      if (row && isSalesDetailStockSettled(row, expectedMap)) settled.add(id);
    }
    if (settled.size === ids.length) return { doneIds: ids, pendingIds: [] };
    if (attempt < attempts) await sleep(delayMs);
  }
  return {
    doneIds: ids.filter((id) => settled.has(id)),
    pendingIds: ids.filter((id) => !settled.has(id)),
  };
};

module.exports = {
  productIdOfSalesDetail,
  productIdOfLive,
  expectedStockByProductSize,
  isSalesDetailStockSettled,
  followUpRecordsForProducts,
  settleSalesDetailStockMirror,
};
