'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withLastGood, reset } = require('../src/services/queryResultCache');
const { createPageReadPolicy } = require('../src/services/pageReadPolicy');

const policy = createPageReadPolicy();
const transient = () => Object.assign(new Error('Data not ready'), { code: 1254607 });

test('查询 last-good：成功缓存，瞬时失败回上次结果并标 stale', async () => {
  reset();
  const key = 'sales_query:t1';
  assert.deepEqual(await withLastGood({ key, policy, load: async () => ({ total: 3 }) }), { total: 3 });
  const stale = await withLastGood({ key, policy, load: async () => { throw transient(); } });
  assert.equal(stale.total, 3);
  assert.equal(stale.stale, true);
  assert.ok(stale.stale_at);
});

test('查询 last-good：没有旧结果 / 确定性错误都照常抛', async () => {
  reset();
  await assert.rejects(() => withLastGood({ key: 'none', policy, load: async () => { throw transient(); } }));
  const err = Object.assign(new Error('bad range'), { statusCode: 400 });
  await assert.rejects(() => withLastGood({ key: 'none', policy, load: async () => { throw err; } }), /bad range/);
});
