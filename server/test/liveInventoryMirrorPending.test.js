'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { LIVE_INVENTORY_MIRROR_REFRESH } = require('../src/config/liveInventoryMirrorRefresh');
const {
  createLiveInventoryMirrorPendingStore, recordPendingLiveInventoryMirrorRefresh,
  runPendingLiveInventoryMirrorRefreshOnce, retryPendingLiveInventoryMirrorRefreshForProduct,
} = require('../src/services/mirror/liveInventoryMirrorPending');

const f = V1_BITABLE_SCHEMA.tables.liveInventory.fields;
const withProduction = async (run) => {
  const prev = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
  try { return await run(); } finally { if (prev === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prev; }
};
const complete = (row) => Object.assign(row, { fields: {
  [f.stockKey]: [{ text: '33772-2|黑色|男|40', type: 'text' }],
  [f.recordId]: [{ text: 'p1', type: 'text' }],
}});
const tmpStore = () => createLiveInventoryMirrorPendingStore({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'live-mirror-pending-')) });

test('pending 落盘：按 live_record_id 建、保留任务/货品、初试延后 30 秒', async () => {
  const store = tmpStore();
  const now = 1000;
  await recordPendingLiveInventoryMirrorRefresh(['l1', 'l2'], {
    taskId: 't1', batchNo: 'b1', source: 'purchase_acceptance',
    productRecordIdByLiveId: { l1: 'p1', l2: 'p2' }, store, now,
  });
  const rows = await store.list();
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.next_attempt_at, now + LIVE_INVENTORY_MIRROR_REFRESH.retryDelaysMs[0]);
    assert.equal(row.attempts, 0);
    assert.equal(row.task_id, 't1');
    assert.equal(row.batch_no, 'b1');
  }
  assert.equal(rows.find((r) => r.live_record_id === 'l1').product_record_id, 'p1');
});

test('后台只处理到期 pending：没齐 → attempts+1、下次延迟；齐了 → 删 pending', async () => {
  const store = tmpStore();
  await recordPendingLiveInventoryMirrorRefresh(['l1'], { taskId: 't1', store, now: 1000 });
  const row = (await store.list())[0];
  const rows = { l1: { fields: {} } };
  const attempts = [];
  const deps = {
    getMirror: () => ({ get: (_table, id) => rows[id] }),
    mirrorRefreshRecord: async (_gateway, _table, id) => { attempts.push(id); return true; },
  };
  const notDue = await withProduction(() => runPendingLiveInventoryMirrorRefreshOnce({
    gateway: {}, store, now: row.next_attempt_at - 1, deps,
  }));
  assert.equal(notDue.due, 0); assert.equal(attempts.length, 0);
  const first = await withProduction(() => runPendingLiveInventoryMirrorRefreshOnce({
    gateway: {}, store, now: row.next_attempt_at, deps,
  }));
  assert.equal(first.stillPending, 1);
  const afterFail = (await store.list())[0];
  assert.equal(afterFail.attempts, 1);
  assert.ok(afterFail.next_attempt_at > row.next_attempt_at, '失败只推后下次尝试，不删 pending');
  complete(rows.l1);
  const second = await withProduction(() => runPendingLiveInventoryMirrorRefreshOnce({
    gateway: {}, store, now: afterFail.next_attempt_at, deps,
  }));
  assert.equal(second.completed, 1);
  assert.equal((await store.list()).length, 0, '补齐后 pending 删掉');
});

test('读标签兜底：只对同货品的 pending 立即重试，忽略 next_attempt_at', async () => {
  const store = tmpStore();
  await recordPendingLiveInventoryMirrorRefresh(['l1', 'other'], {
    store, now: 1, productRecordIdByLiveId: { l1: 'p1', other: 'p2' },
  });
  const rows = { l1: { fields: {} }, other: { fields: {} } };
  const attempts = [];
  const deps = {
    store,
    getMirror: () => ({ get: (_table, id) => rows[id] }),
    mirrorRefreshRecord: async (_gateway, _table, id) => { attempts.push(id); return true; },
  };
  // 此时尚未到 next_attempt_at；读标签仍应立即尝试。
  const outcome = await withProduction(() => retryPendingLiveInventoryMirrorRefreshForProduct({}, 'p1', deps));
  assert.equal(outcome.matched, 1);
  assert.deepEqual(attempts, ['l1'], '不能把别的货品的 pending 也刷了');
  assert.equal(outcome.stillPending, 1);
  complete(rows.l1);
  const fixed = await withProduction(() => retryPendingLiveInventoryMirrorRefreshForProduct({}, 'p1', deps));
  assert.equal(fixed.completed, 1);
  assert.equal((await store.list()).length, 1);
});

test('pending 保存 follow_up_records：库存键齐后回读库存流水和主表', async () => {
  const store = tmpStore();
  const followUpRecords = [
    { tableKey: 'inventoryLedger', recordId: 'ledger_1' },
    { tableKey: 'salesEntry', recordId: 'sale_1' },
  ];
  await recordPendingLiveInventoryMirrorRefresh(['l1'], {
    taskId: 't1', store, now: 1000, followUpRecords,
  });
  const row = (await store.list())[0];
  assert.deepEqual(row.follow_up_records, followUpRecords);

  const rows = { l1: { fields: {} } };
  const calls = [];
  const deps = {
    getMirror: () => ({ get: (_table, id) => rows[id] }),
    mirrorRefreshRecord: async (_gateway, tableKey, id) => {
      calls.push(tableKey + ':' + id);
      if (tableKey === 'liveInventory') complete(rows.l1);
      return true;
    },
  };
  const outcome = await withProduction(() => runPendingLiveInventoryMirrorRefreshOnce({
    gateway: {}, store, now: row.next_attempt_at, deps,
  }));
  assert.equal(outcome.completed, 1);
  assert.deepEqual(calls, ['liveInventory:l1', 'inventoryLedger:ledger_1', 'salesEntry:sale_1']);
  assert.equal((await store.list()).length, 0);
});
