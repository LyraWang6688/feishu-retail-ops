'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { PURCHASE_BEHAVIORS } = require('../src/config/purchaseBehaviors');
const { purchaseKindOf } = require('../src/config/purchaseKinds');
const { createProcurementSubmittedService } = require('../src/services/procurementSubmittedService');

const F = V1_BITABLE_SCHEMA.tables;

const batch = (id, no, purchaseType) => ({
  record_id: id,
  fields: {
    [F.purchaseOrderBatch.fields.batchNo]: no,
    [F.purchaseOrderBatch.fields.purchaseType]: purchaseType,
    [F.purchaseOrderBatch.fields.behavior]: [{ record_ids: ['bh_order'] }],
    [F.purchaseOrderBatch.fields.reportedBy]: [{ id: 'ou1', name: '赵瑞玲' }],
    [F.purchaseOrderBatch.fields.createdAt]: Date.parse('2026-12-10T02:00:00+08:00'),
    [F.purchaseOrderBatch.fields.supplier]: '王丰收',
  },
});

test('已报货：只列鞋类批次，配品批次不进鞋类采购预览区（2026-12-10 线上问题）', async () => {
  const batches = [
    batch('b_shoe', '王丰收-20261206-0001', purchaseKindOf('shoe').label),
    batch('b_acc', '王丰收-20261206-0003', purchaseKindOf('accessory').label),
  ];
  const gateway = {
    table: (key) => F[key],
    listAll: async (key) => {
      if (key === 'purchaseOrderBatch') return batches;
      if (key === 'behavior') return [{ record_id: 'bh_order', fields: { [F.behavior.fields.code]: PURCHASE_BEHAVIORS.order } }];
      return [];
    },
  };
  const service = createProcurementSubmittedService({ gateway, purchaseQuery: {} });
  const out = await service.listSubmitted({ openId: 'ou1', limit: 20 });
  assert.equal(out.total, 1, '只应有 1 张鞋类单');
  assert.equal(out.batches[0].batch_no, '王丰收-20261206-0001');
  assert.ok(out.batches.every((row) => !String(row.batch_no).includes('0003')), '配品批次不能混进来');
});
