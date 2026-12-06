'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { V1_SCHEMA_SCOPES } = require('../src/config/v1SchemaScopes');
const { PURCHASE_KINDS, purchaseKindOf } = require('../src/config/purchaseKinds');

test('配品采购 schema：采购类型 / 配品采购明细 / 配品供应商映射', () => {
  const batch = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch;
  assert.equal(batch.fields.purchaseType, '采购类型');
  const detail = V1_BITABLE_SCHEMA.tables.accessoryPurchaseDetail;
  assert.equal(detail.tableName, '配品采购明细');
  assert.equal(detail.fields.batchNo, '报货批次号');
  assert.equal(detail.fields.accessory, '配品名称');
  assert.equal(detail.fields.specification, '规格说明');
  assert.equal(detail.fields.acceptanceStatus, '验收情况');
  assert.equal(detail.fields.quantity, '数量说明');
  assert.equal(V1_BITABLE_SCHEMA.tables.supplier.fields.accessorySupplier, '配品供应商');
  assert.ok(V1_SCHEMA_SCOPES.purchase.includes('accessoryPurchaseDetail'));
});

test('配品采购类型配置：不碰库存、头行不写数量、逐行验收', () => {
  const kind = purchaseKindOf('accessory');
  assert.ok(kind);
  assert.equal(kind.inventory.enabled, false);
  assert.equal(kind.report.writesHeaderQuantity, false);
  assert.equal(kind.report.writesAmount, false);
  assert.equal(kind.report.writesAcceptance, false);
  assert.equal(kind.acceptance.mode, 'line');
  assert.equal(kind.acceptance.writesInventory, false);
  assert.equal(kind.detail.table, 'accessoryPurchaseDetail');
  assert.equal(PURCHASE_KINDS.shoe.inventory.enabled, true);
});
