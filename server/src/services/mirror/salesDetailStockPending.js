'use strict';

/**
 * 销售明细「库存数量」公式晚算时的落盘 pending（复用 liveInventory 公式补刷的节奏配置）。
 * 立即回读 + 小间隔重试仍没跟上 ⇒ 按 sales_detail_record_id 落盘，后台每 pollIntervalMs 补刷一次，
 * 没跟上就按退避节奏续期，直到镜像里的「库存数量」与实时库存行数一致才删 pending。
 */
const { JsonTaskStore } = require('../../infrastructure/jsonTaskStore');
const { LIVE_INVENTORY_MIRROR_REFRESH, retryDelayMsFor } = require('../../config/liveInventoryMirrorRefresh');
const { settleSalesDetailStockMirror } = require('./salesDetailStockRefresh');
const { logInfo, logWarn } = require('../../utils/logger');

let sharedStore = null;

const createSalesDetailStockPendingStore = ({ dir = LIVE_INVENTORY_MIRROR_REFRESH.salesDetailPendingDir } = {}) => {
  const store = new JsonTaskStore({ dir, idField: 'sales_detail_record_id' });
  return {
    dir: store.dir,
    list: () => store.list(),
    get: (id) => store.get(id),
    remove: (id) => store.remove(id),
    update: (id, patch) => store.update(id, patch),
    async enqueue(recordIds = [], context = {}) {
      const now = Number.isFinite(Number(context.now)) ? Number(context.now) : Date.now();
      let added = 0;
      for (const id of recordIds || []) {
        const recordId = String(id || '').trim();
        if (!recordId) continue;
        const { created } = await store.createIfAbsent({
          sales_detail_record_id: recordId,
          source: String(context.source || 'inventory_refresh'),
          task_id: String(context.taskId || ''),
          batch_no: String(context.batchNo || ''),
          attempts: 0,
          next_attempt_at: now + retryDelayMsFor(0),
          last_error: '',
        });
        if (created) added += 1;
      }
      return added;
    },
  };
};

const getSalesDetailStockPendingStore = () => {
  if (!sharedStore) sharedStore = createSalesDetailStockPendingStore();
  return sharedStore;
};
const setSalesDetailStockPendingStoreForTests = (store) => { sharedStore = store || null; };

const recordPendingSalesDetailStockRefresh = async (recordIds = [], context = {}) => {
  const ids = [...new Set((recordIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) return 0;
  const store = context.store || getSalesDetailStockPendingStore();
  const added = await store.enqueue(ids, context);
  if (added > 0) {
    logInfo('sales_detail.stock_mirror_refresh.pending_queued', {
      pending_count: added,
      task_id: context.taskId || undefined,
      batch_no: context.batchNo || undefined,
    });
  }
  return added;
};

const runPendingSalesDetailStockRefreshOnce = async ({
  gateway, store = getSalesDetailStockPendingStore(), now = Date.now(), deps = {},
} = {}) => {
  const all = await store.list();
  const due = all.filter((row) => Number(row.next_attempt_at || 0) <= Number(now));
  let completed = 0;
  let stillPending = 0;
  for (const row of due) {
    const id = String(row.sales_detail_record_id || '').trim();
    if (!id) continue;
    let outcome = { doneIds: [], pendingIds: [id] };
    try {
      // eslint-disable-next-line no-await-in-loop
      outcome = await settleSalesDetailStockMirror({
        gateway,
        recordIds: [id],
        deps: { ...deps, formulaSync: deps.formulaSync || { maxAttempts: 1, delayMs: 0 } },
      });
    } catch (error) {
      logWarn('sales_detail.stock_mirror_refresh.run_failed', {
        sales_detail_record_id: id, error: String(error?.message || error).slice(0, 300),
      });
    }
    if (!outcome.pendingIds.length) {
      await store.remove(id);
      completed += 1;
      logInfo('sales_detail.stock_mirror_refresh.completed', {
        sales_detail_record_id: id, attempts: Number(row.attempts || 0),
      });
    } else {
      const failed = Number(row.attempts || 0) + 1;
      await store.update(id, (current) => ({
        ...current,
        attempts: failed,
        next_attempt_at: Number(now) + retryDelayMsFor(failed),
        last_error: 'stock_quantity_not_settled',
      }));
      stillPending += 1;
      logWarn('sales_detail.stock_mirror_refresh.still_pending', {
        sales_detail_record_id: id, attempts: failed,
        next_attempt_at: Number(now) + retryDelayMsFor(failed),
      });
    }
  }
  return { due: due.length, completed, stillPending };
};

let runtimeTimer = null;
let inFlight = null;

const startSalesDetailStockRefreshRuntime = ({ gateway, intervalMs, store, deps } = {}) => {
  if (runtimeTimer) return runtimeTimer;
  const g = gateway || new (require('../v1BitableGateway').V1BitableGateway)();
  const useStore = store || getSalesDetailStockPendingStore();
  const every = Number(intervalMs) > 0 ? Number(intervalMs) : LIVE_INVENTORY_MIRROR_REFRESH.pollIntervalMs;
  const tick = () => {
    if (inFlight) return inFlight;
    inFlight = runPendingSalesDetailStockRefreshOnce({ gateway: g, store: useStore, deps })
      .catch((error) => logWarn('sales_detail.stock_mirror_refresh.run_failed', {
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

const stopSalesDetailStockRefreshRuntime = () => {
  if (runtimeTimer) clearInterval(runtimeTimer);
  runtimeTimer = null;
};

module.exports = {
  createSalesDetailStockPendingStore,
  getSalesDetailStockPendingStore,
  setSalesDetailStockPendingStoreForTests,
  recordPendingSalesDetailStockRefresh,
  runPendingSalesDetailStockRefreshOnce,
  startSalesDetailStockRefreshRuntime,
  stopSalesDetailStockRefreshRuntime,
};
