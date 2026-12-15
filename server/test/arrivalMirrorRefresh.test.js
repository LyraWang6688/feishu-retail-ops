'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const arrival = require('../src/services/purchase/arrival');
const { refreshArrivalLiveInventoryMirror } = arrival.__private;

const liveFields = V1_BITABLE_SCHEMA.tables.liveInventory.fields;

const withProduction = async (run) => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try { return await run(); } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
};

test('验收镜像回读：等新建 liveInventory 的库存键/recordID 齐了才返回', async () => {
  const rows = {
    l1: { fields: {} },
    l2: { fields: {} },
  };
  const attempts = [];
  const getMirror = () => ({ get: (_table, id) => rows[id] });
  const mirrorRefreshRecord = async (_gateway, _table, id) => {
    attempts.push(id);
    if (id === 'l1' || attempts.filter((x) => x === 'l2').length >= 2) {
      rows[id].fields[liveFields.stockKey] = [{ text: '33772-2|黑色|男|40', type: 'text' }];
      rows[id].fields[liveFields.recordId] = [{ text: 'p1', type: 'text' }];
    }
    return true;
  };
  await withProduction(() => refreshArrivalLiveInventoryMirror(
    {},
    [{ liveRecordIds: ['l1', 'l2'] }, { liveRecordIds: ['l1'] }],
    { getMirror, mirrorRefreshRecord, sleep: async () => {}, retryDelaysMs: [0, 0, 0] },
  ));
  assert.equal(attempts.filter((x) => x === 'l1').length, 1, '已完整的 id 不重复回读');
  assert.equal(attempts.filter((x) => x === 'l2').length, 2, '未齐的 id 会重试');
});

test('验收镜像回读：重试后仍缺库存键/recordID 就抛错，不把验收标成功', async () => {
  const rows = { l1: { fields: {} } };
  const getMirror = () => ({ get: (_table, id) => rows[id] });
  await withProduction(() => assert.rejects(
    () => refreshArrivalLiveInventoryMirror({}, [{ liveRecordIds: ['l1'] }], {
      getMirror, mirrorRefreshRecord: async () => true, sleep: async () => {}, retryDelaysMs: [0, 0],
    }),
    /验收实时库存镜像回读不完整/,
  ));
});

test('验收镜像回读：测试环境不加载/不刷新真实镜像', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  let called = false;
  try {
    await refreshArrivalLiveInventoryMirror({}, [{ liveRecordIds: ['l1'] }], {
      getMirror: () => null,
      mirrorRefreshRecord: async () => { called = true; return true; },
      sleep: async () => {}, retryDelaysMs: [0],
    });
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  assert.equal(called, false);
});
