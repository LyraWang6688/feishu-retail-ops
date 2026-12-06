'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { createAccessoryPurchaseService } = require('../src/services/accessoryPurchaseService');

const makeGateway = () => {
  const created = [];
  const batches = [];
  const gateway = {
    table(key) { return V1_BITABLE_SCHEMA.tables[key]; },
    async listAll(key) {
      if (key === 'supplier') return [{ record_id: 'sup1', fields: { 供应商名称: '王丰收', 配品供应商: true } }];
      if (key === 'accessory') return [{ record_id: 'acc1', fields: { 名称: '棉垫', 成本: 10 } }];
      if (key === 'purchaseOrderBatch') return batches;
      return [];
    },
    async create(key, values) { created.push([key, values]); return { recordId: 'rec_' + created.length }; },
    async createBatch(key, rows) { created.push([key, rows]); return rows.map((_, i) => ({ recordId: 'd' + i })); },
  };
  return { gateway, created };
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
      { accessoryId: 'acc1', quantity: 3, specification: '黑色，3包' },
      { accessoryId: 'acc1', quantity: 1, specification: '' },
    ],
  });
  assert.equal(result.batchNo, '王丰收-20261206-0001');
  const header = created.find(([key]) => key === 'purchaseOrderBatch')[1];
  assert.equal(header.purchaseType, '配品');
  assert.equal('quantity' in header, false);
  assert.equal('actualAmount' in header, false);
  const details = created.find(([key]) => key === 'accessoryPurchaseDetail')[1];
  assert.equal(details.length, 2);
  assert.equal(details[0].quantity, 3);
  assert.equal(details[0].specification, '黑色，3包');
  assert.equal('acceptanceStatus' in details[0], false);
});
