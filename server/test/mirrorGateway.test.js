'use strict';
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { V1BitableGateway } = require('../src/services/v1BitableGateway');
const { createMirrorStore } = require('../src/services/mirror/mirrorStore');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-gw-'));

const fakeClient = () => {
  const calls = { list: 0, get: 0, batchGet: 0 };
  return {
    calls,
    client: {
      bitable: {
        appTableRecord: {
          list: async () => { calls.list += 1; return { code: 0, data: { items: [{ record_id: 'c1', fields: { 颜色: '黑色' } }], has_more: false } }; },
          get: async () => { calls.get += 1; return { code: 0, data: { record: { record_id: 'p9', fields: { 货号: 'Z' } } } }; },
          batchGet: async () => { calls.batchGet += 1; return { code: 0, data: { records: [{ record_id: 'p9', fields: { 货号: 'Z' } }] } }; },
        },
      },
    },
  };
};

const gatewayOf = (mirror, client) => new V1BitableGateway({ client, mirror, writeScheduler: null });

test('AC-MIR-6 镜像有数据：listAll/get 读本地，0 次飞书', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1', 编号: 'N1' } });
  store.upsert('product', { record_id: 'p2', fields: { 货号: 'A2' } });
  const { client, calls } = fakeClient();
  const gw = gatewayOf(store, client);
  const rows = await gw.listAll('product');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.fields['货号']).sort(), ['A1', 'A2']);
  assert.equal((await gw.get('product', 'p1')).fields['货号'], 'A1');
  assert.equal(calls.list + calls.get + calls.batchGet, 0, '镜像命中时一次飞书都不打');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-7 镜像缺这条记录 ⇒ 回退飞书读单条（不返回空）', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1' } });
  const { client, calls } = fakeClient();
  const gw = gatewayOf(store, client);
  const row = await gw.get('product', 'p9');
  assert.equal(row.fields['货号'], 'Z');
  assert.equal(calls.get, 1, '缺的这条要回退飞书');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-8 getBatch：全部命中走本地；缺一条回退整批', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1' } });
  const { client, calls } = fakeClient();
  const gw = gatewayOf(store, client);
  const hit = await gw.getBatch('product', ['p1']);
  assert.equal(hit.length, 1);
  assert.equal(calls.batchGet, 0);
  const miss = await gw.getBatch('product', ['p1', 'p9']);
  assert.equal(calls.batchGet, 1, '有缺的必须整批回退，不返回半截');
  assert.equal(miss.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-9 镜像空表 ⇒ 回退飞书（安全网，不是开关）', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  const { client, calls } = fakeClient();
  const gw = gatewayOf(store, client);
  const rows = await gw.listAll('color');
  assert.equal(rows.length, 1);
  assert.equal(calls.list, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
test('AC-MIR-10 listByFilter 本地筛选：等值 + 日期区间（0 次飞书）', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('salesEntry', { record_id: 'e1', fields: { 销售单号: 'XSD-1', 录单日: Date.now() } });
  store.upsert('salesEntry', { record_id: 'e2', fields: { 销售单号: 'XSD-2', 录单日: Date.now() - 30 * 86400000 } });
  const { client, calls } = fakeClient();
  const gw = gatewayOf(store, client);
  const byNo = await gw.listByFilter('salesEntry', 'CurrentValue.[销售单号]="XSD-1"');
  assert.equal(byNo.length, 1);
  assert.equal(byNo[0].fields['销售单号'], 'XSD-1');
  const byRange = await gw.listByFilter('salesEntry', 'AND(CurrentValue.[录单日]>=TODAY()-2,CurrentValue.[录单日]<TODAY()+1)');
  assert.equal(byRange.length, 1, '只有今天那条在区间内');
  assert.equal(calls.list, 0, '本地筛选不调飞书');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-11 不认识的公式 ⇒ 回退飞书一次（结果正确）', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('salesEntry', { record_id: 'e1', fields: { 销售单号: 'XSD-1' } });
  const { client, calls } = fakeClient();
  const gw = gatewayOf(store, client);
  const rows = await gw.listByFilter('salesEntry', 'SEARCH(CurrentValue.[备注],"x")');
  assert.equal(calls.list, 1, '解析不了就回退飞书');
  assert.equal(rows.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});