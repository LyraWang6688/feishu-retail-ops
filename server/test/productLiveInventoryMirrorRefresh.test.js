'use strict';
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMirrorStore } = require('../src/services/mirror/mirrorStore');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const {
  productRecordIdsOf, refreshLiveInventoryForProducts,
} = require('../src/services/mirror/productLiveInventoryRefresh');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'product-live-mirror-'));
const productField = V1_BITABLE_SCHEMA.tables.liveInventory.fields.product;

test('AC-MIR-32 货品变更 ⇒ 只回读刷新关联的实时库存镜像行（按货品关联字段筛）', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  const live = (id, productId, category) => store.upsert('liveInventory', {
    record_id: id, fields: { [productField]: [{ record_ids: [productId] }], 品类: [{ text: category }] },
  });
  live('l1', 'p1', '棉鞋');
  live('l2', 'p2', '单鞋');
  live('l3', 'p1', '棉鞋');
  live('l4', 'p9', '棉鞋');
  const calls = [];
  const refreshRecord = async (gateway, tableKey, recordId) => {
    calls.push([tableKey, recordId]);
    const row = store.get('liveInventory', recordId);
    store.upsert('liveInventory', { record_id: recordId, fields: { ...row.fields, 品类: [{ text: '休闲棉鞋' }] } });
    return true;
  };
  const out = await refreshLiveInventoryForProducts({
    mirror: store,
    readGateway: {},
    actionList: [{ record_id: 'p1', action: 'record_edited' }, { record_id: 'p3', action: 'record_edited' }],
    refreshRecord,
  });
  assert.deepEqual(calls.map((item) => item[0]), ['liveInventory', 'liveInventory']);
  assert.deepEqual(calls.map((item) => item[1]).sort(), ['l1', 'l3']);
  assert.deepEqual(out, { matched: 2, refreshed: 2 });
  assert.equal(store.get('liveInventory', 'l1').fields['品类'][0].text, '休闲棉鞋');
  assert.equal(store.get('liveInventory', 'l2').fields['品类'][0].text, '单鞋', '无关货品不动');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-33 货品无关联库存行 ⇒ 不调用刷新', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  let called = 0;
  const out = await refreshLiveInventoryForProducts({
    mirror: store, readGateway: {}, actionList: [{ record_id: 'p1', action: 'record_edited' }],
    refreshRecord: async () => { called += 1; return true; },
  });
  assert.deepEqual(out, { matched: 0, refreshed: 0 });
  assert.equal(called, 0);
  assert.deepEqual(productRecordIdsOf([{ record_id: ' p1 ' }, { record_id: '' }, { record_id: 'p1' }]), ['p1']);
  fs.rmSync(dir, { recursive: true, force: true });
});
