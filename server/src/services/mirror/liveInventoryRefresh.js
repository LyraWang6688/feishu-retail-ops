'use strict';

/**
 * 库存写入后，把 liveInventory 的公式/查找引用列（库存键 / recordID）补读到本地镜像。
 *
 * 2026-12-18：原实现是请求内固定等 6 秒（[0,300,800,1600,3200]），等不齐就 throw；
 * 实测飞书公式可能 10 多分钟后才算好 ⇒ 两次验收在已写成功的情况下被误判失败。
 * 新口径：
 *   1) 写成功后先落 inventory_applied 断点；
 *   2) 对 liveRecordIds 立即回读一次（本文件 attempt...，没有任何 sleep）；
 *   3) 仍缺的 id 写 pending（liveInventoryMirrorPending.js）并交后台慢补刷；
 *   4) 不把『公式还没算好』当验收失败。
 */
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { textValue } = require('../v1BitableGateway');
const { logInfo, logWarn } = require('../../utils/logger');

/**
 * 主指标（库存键 / recordID）补齐后，顺手回读因公式变化而滞后的从属记录（库存流水 / 主表）。
 * 只做一次读取；失败只 warn，不把已成功的业务操作判失败。
 */
const refreshFollowUpRecords = async (gateway, records = [], deps = {}) => {
  const refresh = deps.mirrorRefreshRecord || require('../mirror/writeThrough').mirrorRefreshRecord;
  const salesDetailIds = [];
  for (const item of Array.isArray(records) ? records : []) {
    const tableKey = String(item?.tableKey || '').trim();
    const recordId = String(item?.recordId || '').trim();
    if (!tableKey || !recordId) continue;
    if (tableKey === 'salesDetail') { salesDetailIds.push(recordId); continue; }
    try {
      const ok = await refresh(gateway, tableKey, recordId);
      if (ok === false) logWarn('live_inventory.mirror_refresh.run_failed', {
        stage: 'follow_up_not_refreshed', table_key: tableKey, record_id: recordId,
      });
    } catch (error) {
      logWarn('live_inventory.mirror_refresh.run_failed', {
        stage: 'follow_up_refresh', table_key: tableKey, record_id: recordId,
        error: String(error?.message || error).slice(0, 300),
      });
    }
  }
  if (salesDetailIds.length) {
    try {
      const { settleSalesDetailStockMirror } = require('./salesDetailStockRefresh');
      const outcome = await settleSalesDetailStockMirror({ gateway, recordIds: salesDetailIds, deps });
      if (outcome.pendingIds.length) {
        const recordPending = deps.recordPendingSalesDetailStockRefresh
          || require('./salesDetailStockPending').recordPendingSalesDetailStockRefresh;
        await recordPending(outcome.pendingIds, {
          source: deps.source || 'inventory_refresh',
          taskId: deps.taskId || '',
          batchNo: deps.batchNo || '',
          ...(deps.salesDetailPendingStore ? { store: deps.salesDetailPendingStore } : {}),
        });
      }
    } catch (error) {
      logWarn('sales_detail.stock_mirror_refresh.run_failed', {
        stage: 'follow_up_refresh', error: String(error?.message || error).slice(0, 300),
      });
    }
  }
};

const liveRecordIdsOf = (results = []) => [...new Set((results || []).flatMap((row) => (
  Array.isArray(row?.liveRecordIds) ? row.liveRecordIds : []
)).map((id) => String(id || '').trim()).filter(Boolean))];

/** 立即回读一轮：每个 id 只试一次，不做任何等待/重试。 */
const attemptLiveInventoryMirrorRefresh = async (gateway, results = [], deps = {}) => {
  if (process.env.NODE_ENV !== 'production') return { doneIds: [], pendingIds: [] };
  const liveIds = liveRecordIdsOf(results);
  if (!liveIds.length) return { doneIds: [], pendingIds: [] };
  const fields = V1_BITABLE_SCHEMA.tables.liveInventory?.fields || {};
  if (!fields.stockKey || !fields.recordId) throw new Error('实时库存缺少库存键/recordID 字段映射');
  // 延迟 require：测试/无镜像路径不加载镜像模块。
  const getMirror = deps.getMirror || (() => require('../mirror').getMirror());
  const mirrorRefreshRecord = deps.mirrorRefreshRecord || require('../mirror/writeThrough').mirrorRefreshRecord;
  const pending = new Set(liveIds);
  for (const id of liveIds) {
    try {
      await mirrorRefreshRecord(gateway, 'liveInventory', id);
    } catch (_) { /* 下面按镜像内容判完整，不在这里吞掉后果 */ }
    const record = getMirror()?.get('liveInventory', id);
    const liveFields = record?.fields || {};
    if (String(textValue(liveFields[fields.stockKey])).trim()
      && String(textValue(liveFields[fields.recordId])).trim()) pending.delete(id);
  }
  return {
    doneIds: liveIds.filter((id) => !pending.has(id)),
    pendingIds: [...pending],
  };
};

/**
 * 验收 / 手工调整的共用入口：立即回读一次；仍缺 ⇒ 写 pending（后台慢补刷），不抛错。
 * deps 里可注入 recordPendingLiveInventoryMirrorRefresh（测试用，不落真实 data 目录）。
 */
const refreshLiveInventoryMirror = async (gateway, results = [], deps = {}) => {
  const baseFollowUps = Array.isArray(deps.followUpRecords) ? deps.followUpRecords : [];
  let followUps = baseFollowUps;
  if (process.env.NODE_ENV === 'production') {
    try {
      const productIds = [...new Set((results || [])
        .map((row) => String(row?.productRecordId || '').trim()).filter(Boolean))];
      if (productIds.length) {
        // eslint-disable-next-line global-require
        const mirror = typeof deps.getMirror === 'function' ? deps.getMirror() : require('../mirror').getMirror();
        // eslint-disable-next-line global-require
        const { followUpRecordsForProducts } = require('./salesDetailStockRefresh');
        const extra = followUpRecordsForProducts({ mirror, productIds });
        if (extra.length) {
          const seen = new Set(baseFollowUps.map((item) => `${item?.tableKey}:${item?.recordId}`));
          followUps = [...baseFollowUps, ...extra.filter((item) => !seen.has(`${item.tableKey}:${item.recordId}`))];
        }
      }
    } catch (_) { /* 自动补销售明细刷新失败不影响主流程 */ }
  }
  const outcome = await attemptLiveInventoryMirrorRefresh(gateway, results, deps);
  if (!outcome.pendingIds.length) {
    await refreshFollowUpRecords(gateway, followUps, deps);
    return outcome;
  }
  try {
    const record = deps.recordPendingLiveInventoryMirrorRefresh
      || require('./liveInventoryMirrorPending').recordPendingLiveInventoryMirrorRefresh;
    const productRecordIdByLiveId = {};
    for (const row of results || []) {
      for (const id of (Array.isArray(row?.liveRecordIds) ? row.liveRecordIds : [])) {
        const key = String(id || '').trim();
        if (key) productRecordIdByLiveId[key] = String(row?.productRecordId || '');
      }
    }
    await record(outcome.pendingIds, {
      taskId: deps.taskId || '',
      batchNo: deps.batchNo || '',
      source: deps.source || 'acceptance',
      productRecordIdByLiveId,
      store: deps.pendingStore,
      ...(followUps.length ? { followUpRecords: followUps } : {}),
    });
    logInfo('live_inventory.mirror_refresh.pending_queued', {
      pending_count: outcome.pendingIds.length,
      task_id: deps.taskId || undefined,
      batch_no: deps.batchNo || undefined,
    });
  } catch (error) {
    // pending 落盘失败也不能把已写成功的验收判失败——但必须留痕。
    logWarn('live_inventory.mirror_refresh.queue_failed', {
      pending_count: outcome.pendingIds.length,
      error: String(error?.message || error).slice(0, 300),
    });
  }
  return outcome;
};

module.exports = {
  attemptLiveInventoryMirrorRefresh,
  refreshFollowUpRecords,
  refreshLiveInventoryMirror,
  liveRecordIdsOf,
};
