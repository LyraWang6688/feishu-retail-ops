'use strict';

/**
 * 2026-12-21：withFresh 用共享 gateway.mirrorBypass 记「这一趟 fresh」。
 * 3 路并发 Promise.all 时 previous 互相覆盖，最后 finally 会把 true 留在实例上，
 * 导致之后的普通读全部绕过本地镜像（线上：七匹狼验收后三星 1254607）。
 * 修后 fresh 只带本次调用的 options.bypassMirror=true —— 不写共享字段。
 */
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1BitableGateway } = require('../src/services/v1BitableGateway');

const MIRROR_ROW = { record_id: 'rec_mirror', fields: { 货号: 'MIRROR-1' } };
const FEISHU_ROW = { record_id: 'rec_feishu', fields: { 货号: 'FEISHU-1' } };
const tick = () => new Promise((resolve) => setImmediate(resolve));

const fakeMirror = () => ({
  count: () => 1,
  listAll: () => [MIRROR_ROW],
  get: () => MIRROR_ROW,
});

const listResponse = () => ({ code: 0, data: { items: [FEISHU_ROW], has_more: false } });

test('AC-FRESH-1 3 路 listAllFresh 并发挂起时，普通 listAll 仍命中镜像；结束后 mirrorBypass 未被污染', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let listCalls = 0;
  const client = {
    bitable: {
      appTableRecord: {
        list: async () => { listCalls += 1; await gate; return listResponse(); },
      },
    },
  };
  const gw = new V1BitableGateway({ client, mirror: fakeMirror(), writeScheduler: null });
  assert.equal(gw.mirrorBypass, false, '初始没开 bypass');
  try {
    const fresh = [0, 1, 2].map(() => gw.listAllFresh('product'));
    await tick();
    assert.equal(listCalls, 3, '3 路 fresh 都绕开镜像直读飞书');
    assert.equal(gw.mirrorBypass, false, 'fresh 不得改共享实例的 mirrorBypass');

    const normal = await Promise.race([
      gw.listAll('product'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('普通 listAll 被并发的 fresh 拖住了')), 200)),
    ]);
    assert.deepEqual(normal.map((r) => r.record_id), [MIRROR_ROW.record_id], '同时的普通读仍走本地镜像');
    assert.equal(listCalls, 3, '普通 listAll 不再多打一次飞书');

    release();
    const freshRows = await Promise.all(fresh);
    assert.equal(freshRows.length, 3);
    for (const rows of freshRows) {
      assert.deepEqual(rows.map((r) => r.record_id), [FEISHU_ROW.record_id], 'fresh 返回飞书最新数据');
    }
    assert.equal(gw.mirrorBypass, false, '结束后实例字段仍是 false');
    const after = await gw.listAll('product');
    assert.deepEqual(after.map((r) => r.record_id), [MIRROR_ROW.record_id], '之后普通读继续走镜像');
    assert.equal(listCalls, 3, '普通读没有因为前一次 fresh 被永久污染');
  } finally {
    release();
  }
});

test('AC-FRESH-2 getFresh / listByFilterFresh 本次跨过镜像；listByFilterFresh 空公式回退也保持 fresh', async () => {
  let listCalls = 0;
  let getCalls = 0;
  const client = {
    bitable: {
      appTableRecord: {
        list: async () => { listCalls += 1; return listResponse(); },
        get: async () => { getCalls += 1; return { code: 0, data: { record: FEISHU_ROW } }; },
      },
    },
  };
  const gw = new V1BitableGateway({ client, mirror: fakeMirror(), writeScheduler: null });

  const got = await gw.getFresh('product', MIRROR_ROW.record_id);
  assert.equal(getCalls, 1, 'getFresh 本次必须读飞书，不走镜像 get');
  assert.equal(got.record_id, FEISHU_ROW.record_id);

  const filtered = await gw.listByFilterFresh('product', 'CurrentValue.[货号]="MIRROR-1"');
  assert.equal(listCalls, 1, 'listByFilterFresh 本次必须读飞书');
  assert.equal(filtered[0].record_id, FEISHU_ROW.record_id);

  const emptyFormula = await gw.listByFilterFresh('product', '   ');
  assert.equal(listCalls, 2, '空公式回退 this.listAll 时也必须带 fresh option');
  assert.equal(emptyFormula[0].record_id, FEISHU_ROW.record_id);

  assert.equal(gw.mirrorBypass, false, '所有 fresh 调完仍不修改实例字段');
  const normalRows = await gw.listAll('product');
  assert.equal(normalRows[0].record_id, MIRROR_ROW.record_id, '之后普通 listAll 继续读镜像');
  assert.equal(listCalls, 2);
});
