'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const {
  attemptLiveInventoryMirrorRefresh, refreshLiveInventoryMirror,
} = require('../src/services/mirror/liveInventoryRefresh');

const liveFields = V1_BITABLE_SCHEMA.tables.liveInventory.fields;

const withProduction = async (run) => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try { return await run(); } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
};

const fullLive = (id) => ({ fields: {
  [liveFields.stockKey]: [{ text: '33772-2|黑色|男|40', type: 'text' }],
  [liveFields.recordId]: [{ text: 'p1', type: 'text' }],
}});

test('立即回读：每个 id 只试一次，齐的无 pending；慢的进 pending，不 sleep 不等第二轮', async () => {
  const rows = { l1: { fields: {} }, l2: { fields: {} } };
  const attempts = [];
  const getMirror = () => ({ get: (_table, id) => rows[id] });
  const mirrorRefreshRecord = async (_gateway, _table, id) => {
    attempts.push(id);
    if (id === 'l1') rows.l1 = fullLive('l1');
    return true;
  };
  const outcome = await withProduction(() => attemptLiveInventoryMirrorRefresh({}, [
    { liveRecordIds: ['l1', 'l2'] }, { liveRecordIds: ['l2'] },
  ], { getMirror, mirrorRefreshRecord }));
  assert.deepEqual(outcome.doneIds, ['l1']);
  assert.deepEqual(outcome.pendingIds, ['l2']);
  assert.deepEqual(attempts, ['l1', 'l2'], '只立即试一次，不再做 0/300/800/1600/3200 的固定等待');
});

test('回读没齐 ⇒ 写 pending 并传上下文；不抛错（验收不再被判失败）', async () => {
  const rows = { l1: { fields: {} }, l2: { fields: {} } };
  const recorded = [];
  const outcome = await withProduction(() => refreshLiveInventoryMirror({}, [
    { liveRecordIds: ['l1'], productRecordId: 'p1' },
    { liveRecordIds: ['l2'], productRecordId: 'p2' },
  ], {
    getMirror: () => ({ get: (_table, id) => rows[id] }),
    mirrorRefreshRecord: async () => true,
    taskId: 'arrival_task_1', batchNo: 'CGD-TEST-0001', source: 'purchase_acceptance',
    recordPendingLiveInventoryMirrorRefresh: async (ids, ctx) => { recorded.push({ ids, ctx }); },
  }));
  assert.deepEqual(outcome.pendingIds, ['l1', 'l2']);
  assert.equal(recorded.length, 1);
  assert.deepEqual(recorded[0].ids, ['l1', 'l2']);
  assert.equal(recorded[0].ctx.taskId, 'arrival_task_1');
  assert.equal(recorded[0].ctx.batchNo, 'CGD-TEST-0001');
  assert.equal(recorded[0].ctx.productRecordIdByLiveId.l1, 'p1');
  assert.equal(recorded[0].ctx.productRecordIdByLiveId.l2, 'p2');
});

test('回读齐了 ⇒ 不写 pending', async () => {
  let called = false;
  const outcome = await withProduction(() => refreshLiveInventoryMirror({}, [{ liveRecordIds: ['l1'] }], {
    getMirror: () => ({ get: () => fullLive('l1') }),
    mirrorRefreshRecord: async () => true,
    recordPendingLiveInventoryMirrorRefresh: async () => { called = true; },
  }));
  assert.deepEqual(outcome.pendingIds, []);
  assert.equal(called, false);
});

test('测试环境不加载/不刷新真实镜像', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  let called = false;
  try {
    const outcome = await refreshLiveInventoryMirror({}, [{ liveRecordIds: ['l1'] }], {
      getMirror: () => null,
      mirrorRefreshRecord: async () => { called = true; return true; },
      recordPendingLiveInventoryMirrorRefresh: async () => { called = true; },
    });
    assert.deepEqual(outcome.pendingIds, []);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  assert.equal(called, false);
});

test('follow-up：立即齐了也回读从属记录；没齐则随 pending 上下文保留', async () => {
  const calls = [];
  const followUpRecords = [
    { tableKey: 'inventoryLedger', recordId: 'ledger_1' },
    { tableKey: 'salesEntry', recordId: 'sale_1' },
  ];
  const outcome = await withProduction(() => refreshLiveInventoryMirror({}, [{ liveRecordIds: ['l1'] }], {
    getMirror: () => ({ get: () => fullLive('l1') }),
    mirrorRefreshRecord: async (_gateway, tableKey, id) => { calls.push(tableKey + ':' + id); return true; },
    followUpRecords,
  }));
  assert.deepEqual(outcome.pendingIds, []);
  assert.deepEqual(calls, ['liveInventory:l1', 'inventoryLedger:ledger_1', 'salesEntry:sale_1']);

  const recorded = [];
  await withProduction(() => refreshLiveInventoryMirror({}, [{ liveRecordIds: ['l2'] }], {
    getMirror: () => ({ get: () => ({ fields: {} }) }),
    mirrorRefreshRecord: async () => true,
    recordPendingLiveInventoryMirrorRefresh: async (ids, ctx) => { recorded.push({ ids, ctx }); },
    followUpRecords,
  }));
  assert.deepEqual(recorded[0].ctx.followUpRecords, followUpRecords);
});
