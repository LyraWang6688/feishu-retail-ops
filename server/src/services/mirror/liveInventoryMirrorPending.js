'use strict';

/**
 * 验收 / 手工库存调整写入 liveInventory 后：飞书公式列（库存键 / recordID）慢算时的落盘 pending。
 *
 * · 调用方先『立即回读一次』（liveInventoryRefresh.attemptLiveInventoryMirrorRefresh）。
 * · 仍缺的 live_record_id 进本 store（data/live_inventory_mirror_pending/<live_record_id>.json）。
 * · start...Runtime 在进程启动时恢复，setInterval 只读 due 行；退避由 config 决定。
 * · 补齐 ⇒ 删 pending；仍缺 ⇒ attempts + 1、next_attempt_at = now + 退避。没有『等多久就判失败』。
 */
const { JsonTaskStore } = require('../../infrastructure/jsonTaskStore');
const { LIVE_INVENTORY_MIRROR_REFRESH, retryDelayMsFor } = require('../../config/liveInventoryMirrorRefresh');
const { logInfo, logWarn } = require('../../utils/logger');

let sharedStore = null;

const createLiveInventoryMirrorPendingStore = ({ dir = LIVE_INVENTORY_MIRROR_REFRESH.pendingDir } = {}) => {
  const store = new JsonTaskStore({ dir, idField: 'live_record_id' });
  return {
    dir: store.dir,
    list: () => store.list(),
    get: (id) => store.get(id),
    remove: (id) => store.remove(id),
    update: (id, patch) => store.update(id, patch),
    async enqueue(entries = [], context = {}) {
      const now = Number.isFinite(Number(context.now)) ? Number(context.now) : Date.now();
      let added = 0;
      for (const entry of entries || []) {
        const id = String(typeof entry === 'string' ? entry : (entry?.live_record_id || entry?.liveRecordId || '')).trim();
        if (!id) continue;
        const info = typeof entry === 'string' ? {} : (entry || {});
        const { created } = await store.createIfAbsent({
          live_record_id: id,
          source: String(context.source || 'acceptance'),
          task_id: String(context.taskId || ''),
          batch_no: String(context.batchNo || ''),
          product_record_id: String(info.productRecordId || info.product_record_id || ''),
          attempts: 0,
          next_attempt_at: now + retryDelayMsFor(0),
          last_error: '',
          ...(Array.isArray(context.followUpRecords) && context.followUpRecords.length
            ? { follow_up_records: context.followUpRecords } : {}),
        });
        if (created) added += 1;
      }
      return added;
    },
  };
};

const getLiveInventoryMirrorPendingStore = () => {
  if (!sharedStore) sharedStore = createLiveInventoryMirrorPendingStore();
  return sharedStore;
};
const setLiveInventoryMirrorPendingStoreForTests = (store) => { sharedStore = store || null; };

/** 把这一轮仍缺列的 live_record_id 落盘（已有 pending 不重复建；上下文不覆盖已有）。 */
const recordPendingLiveInventoryMirrorRefresh = async (liveRecordIds = [], context = {}) => {
  const ids = [...new Set((liveRecordIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) return 0;
  const productBy = context.productRecordIdByLiveId || {};
  const entries = ids.map((id) => ({
    live_record_id: id,
    productRecordId: String(productBy[id] || ''),
  }));
  const store = context.store || getLiveInventoryMirrorPendingStore();
  return store.enqueue(entries, context);
};

const markPendingAttemptFailed = async (store, row, now) => {
  const failed = Number(row.attempts || 0) + 1;
  await store.update(row.live_record_id, (current) => ({
    ...current,
    attempts: failed,
    next_attempt_at: now + retryDelayMsFor(failed),
    last_error: 'missing_stock_key_or_record_id',
  }));
  return failed;
};

/** 后台跑一次：只处理 next_attempt_at <= now 的行。 */
const runPendingLiveInventoryMirrorRefreshOnce = async ({
  gateway,
  store = getLiveInventoryMirrorPendingStore(),
  now = Date.now(),
  deps = {},
} = {}) => {
  const { attemptLiveInventoryMirrorRefresh, refreshFollowUpRecords } = require('./liveInventoryRefresh');
  const all = await store.list();
  const due = all.filter((row) => Number(row.next_attempt_at || 0) <= Number(now));
  let completed = 0;
  let stillPending = 0;
  for (const row of due) {
    const id = String(row.live_record_id || '').trim();
    if (!id) continue;
    const outcome = await attemptLiveInventoryMirrorRefresh(gateway, [{
      liveRecordIds: [id],
      productRecordId: row.product_record_id || '',
    }], deps);
    if (!outcome.pendingIds.length) {
      await refreshFollowUpRecords(gateway, row.follow_up_records, deps);
      await store.remove(id);
      completed += 1;
      logInfo('live_inventory.mirror_refresh.completed', {
        live_record_id: id, task_id: row.task_id || undefined, attempts: Number(row.attempts || 0),
      });
    } else {
      const attempts = await markPendingAttemptFailed(store, row, Number(now));
      stillPending += 1;
      logWarn('live_inventory.mirror_refresh.still_pending', {
        live_record_id: id, task_id: row.task_id || undefined, attempts,
        next_attempt_at: Number(now) + retryDelayMsFor(attempts),
      });
    }
  }
  return { due: due.length, completed, stillPending };
};

/** 读兜底：对某个货品的 pending 立即再试（不等 next_attempt_at），返回是否仍有 pending。 */
const retryPendingLiveInventoryMirrorRefreshForProduct = async (gateway, productRecordId, deps = {}) => {
  if (process.env.NODE_ENV !== 'production') return { matched: 0, completed: 0, stillPending: 0 };
  const store = deps.store || getLiveInventoryMirrorPendingStore();
  const { attemptLiveInventoryMirrorRefresh, refreshFollowUpRecords } = require('./liveInventoryRefresh');
  const pid = String(productRecordId || '').trim();
  if (!pid) return { matched: 0, completed: 0, stillPending: 0 };
  const rows = (await store.list()).filter((row) => String(row.product_record_id || '') === pid);
  let completed = 0;
  let stillPending = 0;
  for (const row of rows) {
    const outcome = await attemptLiveInventoryMirrorRefresh(gateway, [{
      liveRecordIds: [row.live_record_id], productRecordId: row.product_record_id || '',
    }], deps);
    if (!outcome.pendingIds.length) {
      await refreshFollowUpRecords(gateway, row.follow_up_records, deps);
      await store.remove(row.live_record_id);
      completed += 1;
    } else {
      await markPendingAttemptFailed(store, row, Date.now());
      stillPending += 1;
    }
  }
  return { matched: rows.length, completed, stillPending };
};

const assertLiveInventoryMirrorReadyForLabel = async (gateway, productRecordId, syncingMessage) => {
  let stillPending = 0;
  try {
    const retried = await retryPendingLiveInventoryMirrorRefreshForProduct(gateway, productRecordId);
    stillPending = Number(retried?.stillPending || 0);
  } catch (error) {
    logWarn('live_inventory.mirror_refresh.read_retry_failed', {
      product_record_id: productRecordId, error: String(error?.message || error).slice(0, 200),
    });
    stillPending = 1;
  }
  if (stillPending > 0) {
    const error = new Error(String(syncingMessage || '库存资料还在同步，请稍等几秒再试。'));
    error.statusCode = 400;
    throw error;
  }
};

let runtimeTimer = null;
let inFlight = null;

/** 进程启动恢复（app.js setImmediate 里调）；每 pollIntervalMs 只读 pending 目录里 due 的行。 */
const startLiveInventoryMirrorRefreshRuntime = ({ gateway, intervalMs, store, deps } = {}) => {
  if (runtimeTimer) return runtimeTimer;
  const g = gateway || new (require('../v1BitableGateway').V1BitableGateway)();
  const useStore = store || getLiveInventoryMirrorPendingStore();
  const every = Number(intervalMs) > 0 ? Number(intervalMs) : LIVE_INVENTORY_MIRROR_REFRESH.pollIntervalMs;
  const tick = () => {
    if (inFlight) return inFlight;
    inFlight = runPendingLiveInventoryMirrorRefreshOnce({ gateway: g, store: useStore, deps })
      .catch((error) => logWarn('live_inventory.mirror_refresh.run_failed', {
        error: String(error?.message || error).slice(0, 300),
      }))
      .finally(() => { inFlight = null; });
    return inFlight;
  };
  tick();
  runtimeTimer = setInterval(tick, every);
  if (runtimeTimer.unref) runtimeTimer.unref();
  return runtimeTimer;
};

const stopLiveInventoryMirrorRefreshRuntime = () => {
  if (runtimeTimer) clearInterval(runtimeTimer);
  runtimeTimer = null;
};

module.exports = {
  createLiveInventoryMirrorPendingStore,
  getLiveInventoryMirrorPendingStore,
  setLiveInventoryMirrorPendingStoreForTests,
  recordPendingLiveInventoryMirrorRefresh,
  runPendingLiveInventoryMirrorRefreshOnce,
  retryPendingLiveInventoryMirrorRefreshForProduct,
  assertLiveInventoryMirrorReadyForLabel,
  startLiveInventoryMirrorRefreshRuntime,
  stopLiveInventoryMirrorRefreshRuntime,
};
