'use strict';

/**
 * 2026-12-30：货品信息 → 实时库存 的公式列联动刷新。
 *
 * 实时库存的「品类 / 库存键」是引用货品信息的公式列；货品被编辑后飞书只对货品记录发
 * record_changed，不会对受影响的实时库存行逐条补发事件。镜像是按行快照、不重算公式，
 * 因此货品事件同步完后，按关联字段找到该货品对应的实时库存行，逐条从飞书回读刷新。
 */
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { strictLinkedRecordIds } = require('../strictLinkIds');
const { mirrorRefreshRecord } = require('./writeThrough');
const { logInfo, logWarn } = require('../../utils/logger');

const productRecordIdsOf = (actionList) => [...new Set(
  (Array.isArray(actionList) ? actionList : [])
    .map((action) => String(action?.record_id || '').trim())
    .filter(Boolean),
)];

const refreshLiveInventoryForProducts = async ({
  mirror, readGateway, actionList = [], refreshRecord = mirrorRefreshRecord,
} = {}) => {
  const productIds = new Set(productRecordIdsOf(actionList));
  const productField = V1_BITABLE_SCHEMA.tables?.liveInventory?.fields?.product;
  if (!mirror || !readGateway || !productField || !productIds.size) {
    return { matched: 0, refreshed: 0 };
  }
  const rows = typeof mirror.listAll === 'function' ? (mirror.listAll('liveInventory') || []) : [];
  const affectedIds = [];
  for (const row of rows) {
    const linked = strictLinkedRecordIds(row?.fields?.[productField]);
    if (linked.some((id) => productIds.has(id))) affectedIds.push(row.record_id);
  }
  if (!affectedIds.length) return { matched: 0, refreshed: 0 };

  let refreshed = 0;
  for (const recordId of affectedIds) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const ok = await refreshRecord(readGateway, 'liveInventory', recordId);
      if (ok !== false) {
        refreshed += 1;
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
    matched: affectedIds.length,
    refreshed,
  });
  return { matched: affectedIds.length, refreshed };
};

module.exports = { productRecordIdsOf, refreshLiveInventoryForProducts };
