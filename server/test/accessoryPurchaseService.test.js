'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { createAccessoryPurchaseService } = require('../src/services/accessoryPurchaseService');

const makeGateway = () => {
  const created = []; const updates = [];
  const accepted = new Set();
  const batches = [];
  const gateway = {
    table(key) { return V1_BITABLE_SCHEMA.tables[key]; },
    async listAll(key) {
      if (key === 'supplier') return [{ record_id: 'sup1', fields: { 供应商名称: '王丰收', 配品供应商: true } }];
      if (key === 'accessory') return [{ record_id: 'acc1', fields: { 名称: '棉垫', 成本: 10 } }];
      if (key === 'purchaseOrderBatch') return batches;
      if (key === 'accessoryPurchaseDetail') return [
        { record_id: 'd1', fields: { 采购明细ID: 'B-01', 报货批次号: [{ record_ids: ['bat1'] }], 配品名称: [{ record_ids: ['acc1'] }], 规格说明: '1件', 数量说明: '1件', 验收情况: accepted.has('d1') } },
        { record_id: 'd2', fields: { 采购明细ID: 'B-02', 报货批次号: [{ record_ids: ['bat1'] }], 配品名称: [{ record_ids: ['acc1'] }], 规格说明: '', 数量说明: '2件', 验收情况: accepted.has('d2') } },
      ];
      return [];
    },
    async create(key, values) { created.push([key, values]); return { recordId: 'rec_' + created.length }; },
    async createBatch(key, rows) { created.push([key, rows]); return rows.map((_, i) => ({ recordId: 'd' + i })); },
    async update(key, id, values) { updates.push([key, id, values]); if (key === 'accessoryPurchaseDetail' && values.acceptanceStatus === true) accepted.add(id); },
  };
  return { gateway, created, updates, batches };
};

test('配品报货 service：写供应主表头 + 配品采购明细，不写数量/金额/验收', async () => {
  const { gateway, created } = makeGateway();
  const service = createAccessoryPurchaseService({
    gateway,
    batchNoGenerator: { async next() { return { batchNo: '王丰收-20261206-0001' }; } },
    references: { async resolveBehavior() { return { recordId: 'bh1' }; } },
  });
  const result = await service.createReport({
    openId: 'ou1', supplierId: 'sup1', submitKey: 'k1',
    lines: [
      { accessoryId: 'acc1', quantity: '3包', specification: '黑色' },
      { accessoryId: 'acc1', quantity: '1件', specification: '' },
    ],
  });
  assert.equal(result.batchNo, '王丰收-20261206-0001');
  const header = created.find(([key]) => key === 'purchaseOrderBatch')[1];
  assert.equal(header.purchaseType, '配品');
  assert.equal('quantity' in header, false);
  assert.equal('actualAmount' in header, false);
  const details = created.find(([key]) => key === 'accessoryPurchaseDetail')[1];
  assert.equal(details.length, 2);
  assert.equal(details[0].quantity, '3包');
  assert.equal(details[0].specification, '黑色');
  assert.equal('acceptanceStatus' in details[0], false);
});

test('配品逐行验收：最后一行完成才写头行金额 + P交易', async () => {
  const { gateway, updates, batches } = makeGateway();
  batches.push({ record_id: 'bat1', fields: { 报货批次号: 'B-1', 采购类型: '配品', 供应商: '王丰收' } });
  const payments = [];
  const service = createAccessoryPurchaseService({
    gateway,
    paymentTransactions: { async writeForSupplier(arg) { payments.push(arg); } },
    now: () => new Date('2026-12-06T03:00:00.000Z'),
  });
  const first = await service.acceptLine({ openId: 'ou1', batchNo: 'B-1', detailId: 'B-01', amount: 99 });
  assert.equal(first.completed, false);
  assert.deepEqual(payments, []);
  const second = await service.acceptLine({ openId: 'ou1', batchNo: 'B-1', detailId: 'B-02', amount: 99 });
  assert.equal(second.completed, true);
  assert.equal(payments.length, 1);
  assert.equal(payments[0].supplierRecordId, 'sup1');
  const headerUpdate = updates.find(([key, id, values]) => key === 'purchaseOrderBatch' && id === 'bat1' && values.actualAmount === 99);
  assert.ok(headerUpdate);
  assert.equal(headerUpdate[2].actualQuantity, undefined);
});
