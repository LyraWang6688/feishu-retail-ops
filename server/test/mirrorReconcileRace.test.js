'use strict';
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMirrorStore } = require('../src/services/mirror/mirrorStore');
const { createMirrorSync } = require('../src/services/mirror/sync');
const { mirrorWriteThrough, mirrorRemove } = require('../src/services/mirror/writeThrough');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-reconcile-'));

const waitFor = async (cond) => {
  for (let i = 0; i < 50; i += 1) {
    if (cond()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('waitFor timeout');
};

const fakeReadGateway = (rowsByTable) => ({
  listAll: async (tableKey) => rowsByTable[tableKey] || [],
  get: async (tableKey, id) => (rowsByTable[tableKey] || []).find((row) => row.record_id === id) || null,
});



test('AC-MIR-31 全量对账：飞书已经没有的记录从本地删掉（残留清理）', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1' } });
  store.upsert('product', { record_id: 'p2', fields: { 货号: 'A2' } });
  const rows = {
    product: [
      { record_id: 'p1', fields: { 货号: 'A1-新' } },
      { record_id: 'p3', fields: { 货号: 'A3' } },
    ],
  };
  const sync = createMirrorSync({ mirror: store, readGateway: fakeReadGateway(rows) });
  await sync.fullSync();
  assert.equal(store.get('product', 'p2'), null, '飞书没有的本地行要删掉');
  assert.equal(store.get('product', 'p1').fields['货号'], 'A1-新');
  assert.equal(store.get('product', 'p3').fields['货号'], 'A3');
  assert.equal(store.count('product'), 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-32 全量对账：读取期间本地新写入的行不当残留删、也不被旧快照覆盖', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1-旧' } });
  store.upsert('product', { record_id: 'p2', fields: { 货号: 'A2' } });
  let release;
  let listAllCalled;
  const listAllStarted = new Promise((resolve) => { listAllCalled = resolve; });
  const readGateway = {
    listAll: (tableKey) => {
      if (tableKey !== 'product') return Promise.resolve([]);
      listAllCalled();
      return new Promise((resolve) => { release = resolve; });
    },
    get: async () => null,
  };
  const sync = createMirrorSync({ mirror: store, readGateway });
  const pending = sync.fullSync();
  await listAllStarted;
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1-扫描中更新' } });
  store.upsert('product', { record_id: 'p3', fields: { 货号: '扫描中新建' } });
  release([{ record_id: 'p1', fields: { 货号: 'A1-旧' } }]);
  await pending;
  assert.equal(store.get('product', 'p1').fields['货号'], 'A1-扫描中更新', '旧快照不能覆盖扫描期间的新值');
  assert.ok(store.get('product', 'p3'), '扫描期间新写入的行不能当残留删');
  assert.equal(store.get('product', 'p2'), null, '没变过的本地多余行要删');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-33 事件回读乱序：编辑回读慢、删除后到 ⇒ 排队后删除最后生效（两个 sync 实例同队）', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1' } });
  const tableId = V1_BITABLE_SCHEMA.tables.product.tableId;
  let releaseGet;
  const readGateway = {
    get: () => new Promise((resolve) => { releaseGet = resolve; }),
    listAll: async () => [],
  };
  const syncA = createMirrorSync({ mirror: store, readGateway });
  const syncB = createMirrorSync({ mirror: store, readGateway });
  const edit = syncA.applyTableChanges(tableId, [{ record_id: 'p1', action: 'record_edited' }]);
  await waitFor(() => typeof releaseGet === 'function');
  const del = syncB.applyTableChanges(tableId, [{ record_id: 'p1', action: 'record_deleted' }]);
  releaseGet({ record_id: 'p1', fields: { 货号: 'A1' } });
  await edit;
  await del;
  assert.equal(store.get('product', 'p1'), null, '删除必须最后生效，旧回读不能把记录写回来');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-34 回读期间本地被更新（写后回写）⇒ 旧回读结果不落盘', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1' } });
  const tableId = V1_BITABLE_SCHEMA.tables.product.tableId;
  let releaseGet;
  const readGateway = {
    get: () => new Promise((resolve) => { releaseGet = resolve; }),
    listAll: async () => [],
  };
  const sync = createMirrorSync({ mirror: store, readGateway });
  const pending = sync.applyTableChanges(tableId, [{ record_id: 'p1', action: 'record_edited' }]);
  await waitFor(() => typeof releaseGet === 'function');
  store.upsert('product', { record_id: 'p1', fields: { 货号: '写后回写的新值' } });
  releaseGet({ record_id: 'p1', fields: { 货号: 'A1-旧快照' } });
  const result = await pending;
  assert.equal(store.get('product', 'p1').fields['货号'], '写后回写的新值');
  assert.equal(result.applied, 0);
  assert.equal(result.stale_skipped, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-35 全量对账：本地曾删过、但飞书这次仍有这条 ⇒ 本轮无并发改动就补回来', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1' } });
  assert.equal(store.remove('product', 'p1'), true);
  assert.equal(store.get('product', 'p1'), null);
  const rows = { product: [{ record_id: 'p1', fields: { 货号: 'A1' } }] };
  const sync = createMirrorSync({ mirror: store, readGateway: fakeReadGateway(rows) });
  await sync.fullSync();
  assert.ok(store.get('product', 'p1'), '读取期间没动过，飞书有就该补回');
  fs.rmSync(dir, { recursive: true, force: true });
});
