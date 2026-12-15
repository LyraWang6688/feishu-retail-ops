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

test('配品逐行验收：最后一行完成才写头行金额 + P交易 + 行为=入库', async () => {
  const { gateway, batches } = makeGateway();
  batches.push({ record_id: 'bat1', fields: { 报货批次号: 'B-1', 采购类型: '配品', 供应商: '王丰收' } });
  const payments = [];
  const arrivals = [];
  const service = createAccessoryPurchaseService({
    gateway,
    references: { async resolveBehavior(code) { return { recordId: 'bh_' + code }; } },
    orderBatches: { async markArrived(batchNo, options) { arrivals.push([batchNo, options]); return { updated: true }; } },
    paymentTransactions: { async writeForSupplier(arg) { payments.push(arg); } },
    now: () => new Date('2026-12-06T03:00:00.000Z'),
  });
  const first = await service.acceptLine({ openId: 'ou1', batchNo: 'B-1', detailId: 'B-01', amount: 99 });
  assert.equal(first.completed, false);
  assert.deepEqual(payments, []);
  assert.equal(arrivals.length, 0, '只验了一部分 ⇒ 不能改成入库');
  const second = await service.acceptLine({ openId: 'ou1', batchNo: 'B-1', detailId: 'B-02', amount: 99 });
  assert.equal(second.completed, true);
  assert.equal(payments.length, 1);
  assert.equal(payments[0].supplierRecordId, 'sup1');
  // 2026-12-10：全部验收完成 ⇒ 与鞋类同一份实现 markArrived，把「发生行为」改成入库，
  //   并把金额/验收人一起写（extraValues），避免「金额写了、行为没写」。
  assert.equal(arrivals.length, 1);
  const [batchNo, options] = arrivals[0];
  assert.equal(batchNo, 'B-1');
  assert.equal(options.behaviorRecordId, 'bh_PURCHASE_IN');
  assert.equal(options.extraValues.actualAmount, 99);
  assert.ok(options.arrivalDate, '必须写出入库日');
});


test('配品验收快递费：部分验收不写，全部完成后写一次费用流水（批次/整数金额/录入人）', async () => {
  const { gateway, batches } = makeGateway();
  batches.push({ record_id: 'bat1', fields: { 报货批次号: 'B-1', 采购类型: '配品', 供应商: '王丰收' } });
  const fees = [];
  const service = createAccessoryPurchaseService({
    gateway,
    references: { async resolveBehavior(code) { return { recordId: 'bh_' + code }; } },
    orderBatches: { async markArrived() { return { updated: true }; } },
    paymentTransactions: { async writeForSupplier() {} },
    documents: { async deliver() { return { ok: true }; } },
    expressFeeLedger: { async recordForPurchase(input) { fees.push(input); return { ok: true }; } },
    now: () => new Date('2026-12-06T03:00:00.000Z'),
  });
  const first = await service.acceptLine({ openId: 'ou1', batchNo: 'B-1', detailId: 'B-01', amount: 99, expressFee: 12 });
  assert.equal(first.completed, false);
  assert.deepEqual(fees, [], '未全部验完不写快递费');
  const second = await service.acceptLine({ openId: 'ou1', batchNo: 'B-1', detailId: 'B-02', amount: 99, expressFee: 12 });
  assert.equal(second.completed, true);
  assert.deepEqual(fees, [{ batchRecordId: 'bat1', amount: 12, operatorOpenId: 'ou1' }]);
  await assert.rejects(
    () => service.acceptLine({ openId: 'ou1', batchNo: 'B-1', detailId: 'B-02', amount: 99, expressFee: '1.5' }),
    /快递费只收整数/,
  );
});
