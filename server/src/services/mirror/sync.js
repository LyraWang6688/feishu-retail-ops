'use strict';

/**
 * 镜像同步：全量校对 + 事件回读（写后回写见 mirrorWriteThrough）。
 *
 * 规则：
 *   · 全量同步：用**镜像关闭**的 gateway 读飞书（rawGateway），逐表对账（补 / 更 / 删）；
 *   · 事件：只处理**镜像已有数据**的表（避免把半张表灌进来导致读切到不完整镜像）；
 *   · 删除事件：标记删除；其余按 id 回读一条（1 次调用）。
 *   · 同一张表的同步任务（事件回读 / 全量）串行排队；回读期间本地版本变过 ⇒ 丢弃。
 */
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { logInfo, logWarn } = require('../../utils/logger');
const { KeyedSerialQueue } = require('../../infrastructure/keyedSerialQueue');
const { refreshLiveInventoryForProducts } = require('./productLiveInventoryRefresh');
const { settleProductRead } = require('./formulaSettle');

// 队列按 mirror 对象挂：调度器与 larkEvents 各自 createMirrorSync，但拿的是同一个 mirror。
const tableQueues = new WeakMap();
const queueOf = (mirror) => {
  let queue = tableQueues.get(mirror);
  if (!queue) { queue = new KeyedSerialQueue(); tableQueues.set(mirror, queue); }
  return queue;
};

const createMirrorSync = ({
  mirror, readGateway, tables, refreshProductDependents, refreshRecord, formulaSync, sleep,
} = {}) => {
  if (!mirror) throw new Error('mirrorSync 需要 mirror');
  if (!readGateway) throw new Error('mirrorSync 需要 readGateway（镜像关闭的网关）');
  const keys = Array.isArray(tables) && tables.length ? tables : mirror.tables;
  const tableKeyByTableId = () => {
    const map = new Map();
    for (const key of keys) {
      const table = V1_BITABLE_SCHEMA.tables[key];
      if (table?.tableId) map.set(table.tableId, key);
    }
    return map;
  };
  let lastFullSyncAt = 0;

  const fullSync = async () => {
    const counts = {};
    const pruned = {};
    const skipped = {};
    for (const tableKey of keys) {
      try {
        const out = await queueOf(mirror).run(tableKey, async () => {
          // 版本快照必须在 await 之前取：读取期间本地变过的行（写后回写等）本轮跳过。
          const before = mirror.snapshotRevisions(tableKey);
          const rows = await readGateway.listAll(tableKey);
          return { count: (rows || []).length, result: mirror.reconcile(tableKey, rows || [], before) };
        });
        counts[tableKey] = out.count;
        pruned[tableKey] = out.result.removed;
        skipped[tableKey] = out.result.skipped;
      } catch (error) {
        counts[tableKey] = -1;
        logWarn('mirror.full_sync.failed', { table_key: tableKey, error: error.message });
      }
    }
    mirror.flush();
    lastFullSyncAt = Date.now();
    logInfo('mirror.full_sync.completed', { tables: counts, pruned, skipped });
    return counts;
  };

  const applyTableChanges = async (tableId, actionList = []) => {
    const key = tableKeyByTableId().get(String(tableId || ''));
    if (!key) return { applied: 0, skipped: 'table_not_mirrored' };
    // 同一张表一张队：这条事件的处理必须等同表前面那条（全量 / 更早的事件）结束。
    // 这样「先编辑、后删除」的删除一定最后执行，不会被晚到的旧回读写回来。
    const outcome = await queueOf(mirror).run(key, async () => {
      if (mirror.count(key) <= 0) return { applied: 0, skipped: 'mirror_empty' };
      let applied = 0;
      let staleSkipped = 0;
      for (const action of actionList) {
        const recordId = String(action?.record_id || '').trim();
        const name = String(action?.action || '');
        if (!recordId) continue;
        try {
          if (/deleted/i.test(name)) {
            mirror.remove(key, recordId);
          } else {
            const revBefore = mirror.revisionOf(key, recordId);
            let record = await readGateway.get(key, recordId);
            if (key === 'product' && record) {
              record = await settleProductRead({
                readGateway, recordId, record,
                ...(formulaSync ? { config: formulaSync } : {}),
                ...(sleep ? { sleep } : {}),
              });
            }
            // 回读期间本地这一行被更新过（写后回写/新事件）⇒ 这份旧结果作废。
            if (mirror.revisionOf(key, recordId) !== revBefore) {
              staleSkipped += 1;
              continue;
            }
            if (record) mirror.upsert(key, record);
          }
          applied += 1;
        } catch (error) {
          logWarn('mirror.sync.failed', { table_key: key, record_id: recordId, error: error.message });
        }
      }
      if (applied || staleSkipped) {
        if (applied) mirror.flush();
        logInfo('mirror.sync.applied', {
          table_key: key, applied, ...(staleSkipped ? { stale_skipped: staleSkipped } : {}),
        });
      }
      return staleSkipped ? { applied, stale_skipped: staleSkipped } : { applied };
    });
    // 2026-12-30：货品信息改了品类/类别 ⇒ 实时库存的公式列跟着变，但飞书不会对
    //   受影响的实时库存行补发 record_changed；镜像需要按关联货品逐条回读刷新。
    if (key === 'product' && Number(outcome?.applied || 0) > 0 && keys.includes('liveInventory')) {
      const refresh = typeof refreshProductDependents === 'function'
        ? refreshProductDependents : refreshLiveInventoryForProducts;
      await queueOf(mirror).run('liveInventory', async () => {
        try {
          await refresh({
            mirror, readGateway, actionList,
            ...(typeof refreshRecord === 'function' ? { refreshRecord } : {}),
            ...(formulaSync ? { formulaSync } : {}),
            ...(sleep ? { sleep } : {}),
          });
        } catch (error) {
          logWarn('mirror.sync.failed', {
            table_key: 'liveInventory', trigger_table: 'product',
            error: String(error?.message || error).slice(0, 300),
          });
        }
      });
    }
    return outcome;
  };

  const stats = () => ({ last_full_sync_at: lastFullSyncAt || null, tables: keys.length });

  return { fullSync, applyTableChanges, stats, keys };
};

module.exports = { createMirrorSync };
