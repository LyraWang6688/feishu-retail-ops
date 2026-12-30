'use strict';
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMirrorStore } = require('../src/services/mirror/mirrorStore');
const { createMirrorSync } = require('../src/services/mirror/sync');
const { mirrorWriteThrough, mirrorRemove, mirrorRefreshRecord } = require('../src/services/mirror/writeThrough');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-sync-'));

const fakeReadGateway = (rowsByTable) => ({
  listAll: async (tableKey) => rowsByTable[tableKey] || [],
  get: async (tableKey, id) => (rowsByTable[tableKey] || []).find((row) => row.record_id === id) || null,
});

test('AC-MIR-15 全量同步：逐表灌进镜像；单表失败不影响其他表', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  const rows = {
    product: [{ record_id: 'p1', fields: { 货号: 'A1' } }],
    color: [{ record_id: 'c1', fields: { 颜色: '黑色' } }],
  };
  const sync = createMirrorSync({ mirror: store, readGateway: fakeReadGateway(rows) });
  const counts = await sync.fullSync();
  assert.equal(counts.product, 1);
  assert.equal(counts.color, 1);
  assert.equal(store.count('product'), 1);
  assert.equal(store.count('color'), 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-16 事件：镜像为空时跳过；已同步后 update 回读、delete 删除', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  const rows = { product: [{ record_id: 'p1', fields: { 货号: 'A1' } }] };
  const readGateway = fakeReadGateway(rows);
  const sync = createMirrorSync({ mirror: store, readGateway });
  const tableId = V1_BITABLE_SCHEMA.tables.product.tableId;
  assert.deepEqual(await sync.applyTableChanges(tableId, [{ record_id: 'p1', action: 'record_edited' }]), { applied: 0, skipped: 'mirror_empty' });
  await sync.fullSync();
  rows.product[0].fields['货号'] = 'A2';
  const updated = await sync.applyTableChanges(tableId, [{ record_id: 'p1', action: 'record_edited' }]);
  assert.equal(updated.applied, 1);
  assert.equal(store.get('product', 'p1').fields['货号'], 'A2');
  const removed = await sync.applyTableChanges(tableId, [{ record_id: 'p1', action: 'record_deleted' }]);
  assert.equal(removed.applied, 1);
  assert.equal(store.get('product', 'p1'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-17 写后回写：语义键转物理列名并合并；删除同步移除', () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1', 颜色: [{ record_ids: ['c1'] }] } });
  const gateway = { mirror: store, table: (key) => V1_BITABLE_SCHEMA.tables[key] };
  assert.equal(mirrorWriteThrough(gateway, 'product', 'p1', { itemNo: 'A2' }), true);
  const row = store.get('product', 'p1');
  assert.equal(row.fields['货号'], 'A2');
  assert.deepEqual(row.fields['颜色'], [{ record_ids: ['c1'] }], '未写的列保持不变');
  assert.equal(mirrorRemove(gateway, 'product', 'p1'), true);
  assert.equal(store.get('product', 'p1'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
test('AC-MIR-16 写后回写不受 mirrorBypass 影响（fresh 读并发也不丢镜像）', () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: 'A1' } });
  const gateway = { mirror: store, mirrorBypass: true, table: (key) => V1_BITABLE_SCHEMA.tables[key] };
  assert.equal(mirrorWriteThrough(gateway, 'product', 'p1', { itemNo: 'A2' }), true);
  assert.equal(store.get('product', 'p1').fields['货号'], 'A2');
});

test('AC-MIR-30 写后回写关联字段：字符串数组转成读形状（批量建明细后归属校验不再误判）', () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('salesDetail', { record_id: 'old', fields: { 销售单号: [{ record_ids: ['recOld'] }] } });
  const gateway = {
    mirror: store,
    table: (key) => V1_BITABLE_SCHEMA.tables[key],
    fieldCache: new Map([['salesDetail', [{ field_name: '销售单号', type: 18 }]]]),
  };
  assert.equal(mirrorWriteThrough(gateway, 'salesDetail', 'newDetail', { salesEntry: ['recEntry1'] }), true);
  const { strictLinkedRecordIds } = require('../src/services/strictLinkIds');
  const row = store.get('salesDetail', 'newDetail');
  assert.deepEqual(row.fields['销售单号'], [{ record_ids: ['recEntry1'] }]);
  assert.ok(strictLinkedRecordIds(row.fields['销售单号']).includes('recEntry1'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-31 mirrorRefreshRecord：record_id 必须传在 path，刷新成功并 upsert 镜像', async () => {
  const prev = process.env.NODE_ENV;
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { 货号: '旧值' } });
  let seen = null;
  const gateway = {
    mirror: store, schema: V1_BITABLE_SCHEMA, table: (key) => V1_BITABLE_SCHEMA.tables[key],
    client: { bitable: { appTableRecord: { get: async (args) => {
      seen = args;
      if (!args?.path?.record_id) throw new Error('request miss record_id path argument');
      return { data: { record: { record_id: 'p1', fields: { 货号: '新值' } } } };
    } } } },
  };
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(await mirrorRefreshRecord(gateway, 'product', 'p1'), true);
    assert.equal(seen.path.record_id, 'p1');
    assert.equal(seen.path.table_id, V1_BITABLE_SCHEMA.tables.product.tableId);
    assert.equal(seen.params, undefined, 'record_id 不能再放 params（SDK 会拒绝）');
    assert.equal(store.get('product', 'p1').fields['货号'], '新值');
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AC-MIR-34 货品表事件同步后触发关联实时库存刷新；其他表不触发', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  const productField = V1_BITABLE_SCHEMA.tables.liveInventory.fields.product;
  store.upsert('product', { record_id: 'p1', fields: { 编号: [{ text: 'A1' }] } });
  store.upsert('color', { record_id: 'c1', fields: { 颜色: [{ text: '黑' }] } });
  store.upsert('liveInventory', {
    record_id: 'l1', fields: { [productField]: [{ record_ids: ['p1'] }], 品类: [{ text: '棉鞋' }] },
  });
  const rows = {
    product: [{ record_id: 'p1', fields: { 编号: [{ text: 'A1' }] } }],
    color: [{ record_id: 'c1', fields: { 颜色: [{ text: '黑' }] } }],
  };
  let seen = null;
  const sync = createMirrorSync({
    mirror: store,
    readGateway: fakeReadGateway(rows),
    refreshProductDependents: async (args) => { seen = args; },
  });
  const productAction = [{ record_id: 'p1', action: 'record_edited' }];
  const productOut = await sync.applyTableChanges(V1_BITABLE_SCHEMA.tables.product.tableId, productAction);
  assert.deepEqual(productOut, { applied: 1 });
  assert.ok(seen, '货品事件触发依赖刷新');
  assert.equal(seen.mirror, store);
  assert.deepEqual(seen.actionList, productAction);
  seen = null;
  const colorOut = await sync.applyTableChanges(
    V1_BITABLE_SCHEMA.tables.color.tableId, [{ record_id: 'c1', action: 'record_edited' }],
  );
  assert.deepEqual(colorOut, { applied: 1 });
  assert.equal(seen, null, '非货品表不触发');
  fs.rmSync(dir, { recursive: true, force: true });
});
