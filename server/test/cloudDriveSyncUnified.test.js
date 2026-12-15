'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { CLOUD_DRIVE_SYNC } = require('../src/config/cloudDriveSync');
const { createSupplyDocumentSyncService } = require('../src/services/supplyDocumentSyncService');

test('云盘同步统一登记表：包含 货品样例图 / 配品样例图 / 供应单据 三个来源', () => {
  assert.deepEqual(CLOUD_DRIVE_SYNC.sources.map((s) => s.key), ['product', 'accessory', 'purchaseOrderBatch']);
  assert.ok(CLOUD_DRIVE_SYNC.sources.every((s) => s.backfill === true));
});

test('供应单据补漏判据：入库/退货有单据未勾才补，报货/已勾不补', () => {
  const svc = createSupplyDocumentSyncService({ gateway: {} });
  const docs = [{ file_token: 't1', name: 'a.png' }];
  assert.equal(svc.isPending({ fields: { 发生行为: '入库', 我方单据: docs, 单据同步: false } }), true);
  assert.equal(svc.isPending({ fields: { 发生行为: '入库', 对方单据: docs, 单据同步: false } }), true);
  assert.equal(svc.isPending({ fields: { 发生行为: '退货', 我方单据: docs, 单据同步: false } }), true);
  assert.equal(svc.isPending({ fields: { 发生行为: '退货', 对方单据: docs, 单据同步: false } }), false);
  assert.equal(svc.isPending({ fields: { 发生行为: '报货', 我方单据: docs, 单据同步: false } }), false);
  assert.equal(svc.isPending({ fields: { 发生行为: '入库', 我方单据: docs, 单据同步: true } }), false);
  assert.equal(svc.isPending({ fields: { 发生行为: '入库', 我方单据: [], 单据同步: false } }), false);
});
