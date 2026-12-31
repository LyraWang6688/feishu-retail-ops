'use strict';

/**
 * 2026-12-30：货品信息 → 实时库存 的公式列联动刷新。
 *
 * 实时库存的「品类 / 库存键」是引用货品信息的公式列；货品被编辑后飞书只对货品记录发
 * record_changed，不会对受影响的实时库存行逐条补发事件。镜像是按行快照、不重算公式，
 * 因此货品事件同步完后，按关联字段找到该货品对应的实时库存行，逐条从飞书回读刷新。
 */
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { MIRROR_FORMULA_SYNC } = require('../../config/mirrorFormulaSync');
const { strictLinkedRecordIds } = require('../strictLinkIds');
const { mirrorRefreshRecord } = require('./writeThrough');
const { liveInventoryFormulaSettled } = require('./formulaSettle');
const { textValue } = require('../v1BitableGateway');
const { logInfo, logWarn } = require('../../utils/logger');

const defaultSleep = (ms) => (ms > 0 ? new Promise((resolve) => { setTimeout(resolve, ms); }) : Promise.resolve());

const productRecordIdsOf = (actionList) => [...new Set(
  (Array.isArray(actionList) ? actionList : [])
    .map((action) => String(action?.record_id || '').trim())
    .filter(Boolean),
)];

const refreshLiveInventoryForProducts = async ({
  mirror, readGateway, actionList = [], refreshRecord = mirrorRefreshRecord,
  formulaSync = MIRROR_FORMULA_SYNC, sleep = defaultSleep,
} = {}) => {
  const productIds = new Set(productRecordIdsOf(actionList));
  const productField = V1_BITABLE_SCHEMA.tables?.liveInventory?.fields?.product;
  if (!mirror || !readGateway || !productField || !productIds.size) {
    return { matched: 0, refreshed: 0 };
  }
  const rows = typeof mirror.listAll === 'function' ? (mirror.listAll('liveInventory') || []) : [];
  const affected = [];
  for (const row of rows) {
    const linked = strictLinkedRecordIds(row?.fields?.[productField]);
    const productId = linked.find((id) => productIds.has(id));
    if (productId) affected.push({ recordId: row.record_id, productId });
  }
  if (!affected.length) return { matched: 0, refreshed: 0 };

  const productNumberField = V1_BITABLE_SCHEMA.tables?.product?.fields?.number;
  const productNumberOf = (productId) => {
    let product = null;
    try { product = mirror.get('product', productId) || null; } catch (_) { product = null; }
    if (!productNumberField) return '';
    return textValue(product?.fields?.[productNumberField]).trim();
  };
  const maxAttempts = Math.max(1, Number(formulaSync?.maxAttempts) || 1);
  const delayMs = Math.max(0, Number(formulaSync?.delayMs) || 0);
  let refreshed = 0;
  for (const { recordId, productId } of affected) {
    try {
      let ok = true;
      let settled = false;
      let attempts = 0;
      while (attempts < maxAttempts) {
        attempts += 1;
        // eslint-disable-next-line no-await-in-loop
        const result = await refreshRecord(readGateway, 'liveInventory', recordId);
        if (result === false) { ok = false; break; }
        let row = null;
        try { row = mirror.get('liveInventory', recordId) || null; } catch (_) { row = null; }
        if (liveInventoryFormulaSettled(row, productNumberOf(productId))) { settled = true; break; }
        if (attempts < maxAttempts) {
          // eslint-disable-next-line no-await-in-loop
          await sleep(delayMs);
        }
      }
      if (ok) {
        refreshed += 1;
        if (!settled) {
          logWarn('mirror.formula_sync.unsettled', {
            table_key: 'liveInventory', record_id: recordId, attempts,
          });
        }
      } else {
        logWarn('live_inventory.mirror_refresh.run_failed', {
          stage: 'product_dependent_refresh', table_key: 'liveInventory', record_id: recordId,
        });
      }
    } catch (error) {
      logWarn('live_inventory.mirror_refresh.run_failed', {
        stage: 'product_dependent_refresh', table_key: 'liveInventory', record_id: recordId,
        error: String(error?.message || error).slice(0, 300),
      });
    }
  }
  logInfo('mirror.sync.dependents_refreshed', {
    trigger_table: 'product',
    table_key: 'liveInventory',
    trigger_records: productIds.size,
    matched: affected.length,
    refreshed,
  });
  return { matched: affected.length, refreshed };
};

module.exports = { productRecordIdsOf, refreshLiveInventoryForProducts };
