'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getProductSearchSnapshot, peekProductSearchSnapshot, warmProductSearchSnapshot, resetProductSearchSnapshot,
  invalidateProductSearchSnapshot,
} = require('../src/services/productSearchSnapshot');

test('快照 TTL 内命中；过期时先返回旧数据，后台刷新失败也不影响', async () => {
  resetProductSearchSnapshot();
  let now = 1_000;
  let fail = false;
  const gateway = {
    schema: { appToken: 'app_snapshot_test' },
    table: () => ({ tableId: 'tbl_product' }),
    listAll: async () => {
      if (fail) throw new Error('1254607');
      return [{ record_id: 'r1' }];
    },
  };
  await warmProductSearchSnapshot({ gateway, now: () => now });
  assert.equal((await getProductSearchSnapshot({ gateway, now: () => now, ttlMs: 60_000 })).length, 1);

  now += 61_000; // 过期
  fail = true;
  const rows = await getProductSearchSnapshot({ gateway, now: () => now, ttlMs: 60_000 });
  assert.equal(rows.length, 1, '过期但刷新失败 ⇒ 继续用旧快照');
  await new Promise((resolve) => setImmediate(resolve));
});

test('新增货品 invalidate ⇒ 下一次搜索等刷新，立刻拿到新行', async () => {
  resetProductSearchSnapshot();
  let rows = [{ record_id: 'old' }];
  const gateway = {
    schema: { appToken: 'app_snapshot_test_add' },
    table: () => ({ tableId: 'tbl_product' }),
    listAll: async () => rows,
  };
  await warmProductSearchSnapshot({ gateway });
  rows = [{ record_id: 'old' }, { record_id: 'new' }];
  invalidateProductSearchSnapshot();
  const got = await getProductSearchSnapshot({ gateway, ttlMs: 60 * 60 * 1000 });
  assert.deepEqual(got.map((row) => row.record_id), ['old', 'new'], '不能先回旧快照把新增货品漏掉');
});

test('从未成功读过且刷新失败 ⇒ 抛错，不假装空结果', async () => {
  resetProductSearchSnapshot();
  const gateway = {
    schema: { appToken: 'app_snapshot_test_2' },
    table: () => ({ tableId: 'tbl_product' }),
    listAll: async () => { throw new Error('1254607'); },
  };
  await assert.rejects(
    () => getProductSearchSnapshot({ gateway, ttlMs: 60_000 }),
    /1254607/,
  );
});
test('peek 只返回新鲜快照：不 load、过期/invalidate 返回 null', async () => {
  resetProductSearchSnapshot();
  let now = 1_000;
  let reads = 0;
  const gateway = {
    schema: { appToken: 'app_snapshot_peek' },
    table: () => ({ tableId: 'tbl_product' }),
    listAll: async () => { reads += 1; return [{ record_id: 'r1' }]; },
  };
  assert.equal(peekProductSearchSnapshot({ gateway, now: () => now }), null, '没预热 ⇒ null');
  assert.equal(reads, 0, 'peek 绝不触发整表读');
  await warmProductSearchSnapshot({ gateway, now: () => now });
  assert.equal(peekProductSearchSnapshot({ gateway, now: () => now, ttlMs: 60_000 }).length, 1);
  now += 61_000;
  assert.equal(peekProductSearchSnapshot({ gateway, now: () => now, ttlMs: 60_000 }), null, '过期 ⇒ null');
  await warmProductSearchSnapshot({ gateway, now: () => now });
  invalidateProductSearchSnapshot();
  assert.equal(peekProductSearchSnapshot({ gateway, now: () => now, ttlMs: 60_000 }), null, 'invalidate ⇒ null');
});
