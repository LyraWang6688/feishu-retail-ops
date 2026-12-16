const path = require('node:path');
const fs = require('node:fs');
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { CLOUD_DRIVE_SYNC, sourceOf } = require('../src/config/cloudDriveSync');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { DESTINATIONS } = require('../src/config/driveSync');
const { SAMPLE_IMAGE_DRIVE } = require('../src/config/sampleImageDrive');
const { ACCESSORY_SAMPLE_IMAGE_DRIVE } = require('../src/config/accessorySampleImageDrive');
const SUPPLY = require('../src/config/supplyDocumentSync');
const { createSupplyDocumentSyncService } = require('../src/services/supplyDocumentSyncService');
const { createSampleImageDriveService } = require('../src/services/sampleImageDriveService');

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

test('登记表与 schema 对齐：表 / 附件字段 / 勾选列 / 目标 都存在（写错就红）', () => {
  const seen = new Set();
  for (const src of CLOUD_DRIVE_SYNC.sources) {
    assert.ok(!seen.has(src.key), '来源 key 不能重复: ' + src.key);
    seen.add(src.key);
    const table = V1_BITABLE_SCHEMA.tables[src.key];
    assert.ok(table, 'schema 缺少表 ' + src.key);
    for (const fieldKey of src.attachmentFields || []) {
      assert.ok(table.fields[fieldKey], `${src.key}.${fieldKey} 不在 schema 语义字段里`);
    }
    assert.ok(table.fields[src.syncedField], `${src.key}.${src.syncedField} 不在 schema 语义字段里`);
    assert.ok(DESTINATIONS[src.destination], `destination 未登记: ${src.destination}`);
    assert.equal(typeof src.handler, 'string');
    if ((src.triggers || []).length) {
      assert.ok(src.events?.dispatchFailed && src.events?.notWired, '事件型来源要有原日志事件名');
    }
  }
});

test('业务 config 的附件字段 / 勾选列 / 触发动作 / 目标 来自登记表（不是另抄一份）', () => {
  const p = sourceOf('product');
  const a = sourceOf('accessory');
  const s = sourceOf('purchaseOrderBatch');
  assert.equal(SAMPLE_IMAGE_DRIVE.fields.sampleImage, p.attachmentFields[0]);
  assert.equal(SAMPLE_IMAGE_DRIVE.fields.synced, p.syncedField);
  assert.deepEqual(SAMPLE_IMAGE_DRIVE.events.created, p.triggers);
  assert.equal(ACCESSORY_SAMPLE_IMAGE_DRIVE.fields.sampleImage, a.attachmentFields[0]);
  assert.equal(ACCESSORY_SAMPLE_IMAGE_DRIVE.fields.synced, a.syncedField);
  assert.deepEqual(ACCESSORY_SAMPLE_IMAGE_DRIVE.events.created, a.triggers);
  const sf = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;
  assert.equal(SUPPLY.fields.myDocuments, sf[s.attachmentFields[0]]);
  assert.equal(SUPPLY.fields.counterpartyDocuments, sf[s.attachmentFields[1]]);
  assert.equal(SUPPLY.fields.documentSync, sf[s.syncedField]);
  assert.equal(sourceOf('nope'), null);
});

test('货品样例图 service.isPending：有图未勾 true；无图 / 已勾 / 非图片 false', () => {
  const F = V1_BITABLE_SCHEMA.tables.product.fields;
  const service = createSampleImageDriveService({ gateway: {} });
  const image = { file_token: 'f1', name: 'x.jpg', type: 'image/jpeg' };
  assert.equal(service.isPending({ fields: { [F.sampleImage]: [image], [F.sampleImageSynced]: false } }), true);
  assert.equal(service.isPending({ fields: { [F.sampleImage]: [], [F.sampleImageSynced]: false } }), false);
  assert.equal(service.isPending({ fields: { [F.sampleImage]: [image], [F.sampleImageSynced]: true } }), false);
  assert.equal(service.isPending({ fields: { [F.sampleImage]: [{ ...image, type: 'application/pdf', name: 'x.pdf' }], [F.sampleImageSynced]: false } }), false);
});

test('哨兵：larkEvents 不再按表手写云盘同步分支，只调 dispatcher；backfill 不再写死 product', () => {
  const larkEvents = fs.readFileSync(path.join(__dirname, '../src/routes/larkEvents.js'), 'utf8');
  assert.ok(larkEvents.includes('createCloudDriveSyncDispatcher'));
  assert.equal(/service\?\.sampleImageDrive|service\?\.accessorySampleImageDrive/.test(larkEvents), false);
  const backfill = fs.readFileSync(path.join(__dirname, '../src/services/sampleImageBackfillService.js'), 'utf8');
  assert.equal(backfill.includes("key: 'product'"), false, '补漏服务不应再写死 product 来源');
  assert.equal(backfill.includes('extraSources'), false);
});
