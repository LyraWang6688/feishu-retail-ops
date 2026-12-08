'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAccessorySaleOrderService } = require('../src/services/accessorySaleOrderService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

test('配品销售 schema：金额列已映射', () => {
  assert.equal(V1_BITABLE_SCHEMA.tables.accessorySale.fields.amount, '金额');
});

const makeGateway = () => {
  const payments = [];
  const details = [];
  return {
    payments, details,
    async listAll(tableKey) { return tableKey === 'paymentRecord' ? payments.map((row) => ({ record_id: row.id, fields: { [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.receiptId]: row.receiptId } })) : []; },
    async create(tableKey, fields) { const id = 'pay_' + (payments.length + 1); payments.push({ id, fields }); return { recordId: id }; },
    async update(tableKey, id, fields) { const row = payments.find((item) => item.id === id); if (row) Object.assign(row.fields, fields); return {}; },
    async createBatch(tableKey, rows) { return rows.map((fields, index) => { const id = 'line_' + (details.length + 1); details.push({ id, fields }); return { recordId: id }; }); },
  };
};

test('配品销售：一笔 S交易明细 + 多条明细，编号 PX 主号 + 行号', async () => {
  const gateway = makeGateway();
  const service = createAccessorySaleOrderService({ gateway, now: () => Date.parse('2026-11-24T14:00:00.000Z') });
  const result = await service.create({
    items: [{ accessoryRecordId: 'acc_belt', quantity: 1, amount: 39 }, { accessoryRecordId: 'acc_pad', quantity: 1, amount: 19 }],
    amount: 58, methodRecordId: 'pm_wechat', operatorOpenId: 'ou_a',
  });
  assert.equal(result.ok, true);
  assert.equal(result.orderNo, 'PX-20261124-0001');
  assert.equal(gateway.payments.length, 1);
  assert.equal(gateway.payments[0].fields.amount, 58);
  assert.equal(gateway.details.length, 2);
  assert.deepEqual(gateway.details.map((row) => row.fields.orderNo), ['PX-20261124-0001-01', 'PX-20261124-0001-02']);
  assert.deepEqual(gateway.details.map((row) => row.fields.amount), [39, 19]);
  assert.equal(gateway.details[0].fields.payment[0], 'pay_1');
  assert.equal(gateway.details[0].fields.operator[0].id, 'ou_a');
});

test('资金页配品：复用 PX 取号，只写明细，关联已有 S交易明细', async () => {
  const gateway = makeGateway();
  gateway.listAll = async (tableKey) => {
    if (tableKey === 'accessorySale') return [];
    return tableKey === 'paymentRecord' ? [] : [];
  };
  const service = createAccessorySaleOrderService({
    gateway,
    orderNoCache: { next: async () => ({ orderNo: 'PX-20261206-0010', sequence: 10 }) },
  });
  const result = await service.createDetailsForExistingSale({
    paymentRecordId: 'pay_existing',
    items: [{ accessoryRecordId: 'acc_belt', quantity: 2, amount: 78 }],
    operatorOpenId: 'ou_a',
  });
  assert.equal(result.ok, true);
  assert.equal(result.orderNo, 'PX-20261206-0010');
  assert.equal(gateway.payments.length, 0, '不允许为资金页再建 S交易明细');
  assert.equal(gateway.details.length, 1);
  assert.equal(gateway.details[0].fields.orderNo, 'PX-20261206-0010-01');
  assert.equal(gateway.details[0].fields.amount, 78);
  assert.equal(gateway.details[0].fields.payment[0], 'pay_existing');
});

test('配品销售：金额 / 名称 / 重复配品校验', async () => {
  const service = createAccessorySaleOrderService({ gateway: makeGateway(), now: () => Date.now() });
  assert.equal((await service.create({ items: [{ accessoryRecordId: 'a', quantity: 1, amount: 1 }], amount: 0, methodRecordId: 'm' })).code, 'invalid_amount');
  assert.equal((await service.create({ items: [], amount: 1, methodRecordId: 'm' })).code, 'invalid_items');
  assert.equal((await service.create({ items: [{ accessoryRecordId: 'a', quantity: 1, amount: 1 }, { accessoryRecordId: 'a', quantity: 1, amount: 1 }], amount: 2, methodRecordId: 'm' })).code, 'duplicate_item');
  assert.equal((await service.create({ items: [{ accessoryRecordId: 'a', quantity: 1 }], amount: 1, methodRecordId: 'm' })).code, 'invalid_items');
});
test('配品销售：注入共享 PX 取号器 ⇒ 直接用预占号，不整表读 S交易明细', async () => {
  const gateway = makeGateway();
  let paymentListAll = 0;
  const originalListAll = gateway.listAll;
  gateway.listAll = async (tableKey) => {
    if (tableKey === 'paymentRecord') paymentListAll += 1;
    return originalListAll(tableKey);
  };
  const service = createAccessorySaleOrderService({
    gateway,
    now: () => Date.parse('2026-11-24T14:00:00.000Z'),
    orderNoCache: { next: async () => ({ orderNo: 'PX-20261124-0009', sequence: 9 }) },
  });
  const result = await service.create({
    items: [{ accessoryRecordId: 'acc_belt', quantity: 1, amount: 58 }],
    amount: 58, methodRecordId: 'pm_wechat', operatorOpenId: 'ou_a',
  });
  assert.equal(result.ok, true);
  assert.equal(result.orderNo, 'PX-20261124-0009');
  assert.equal(gateway.payments[0].fields.receiptId, 'PX-20261124-0009');
  assert.equal(paymentListAll, 0, '预占号路径不许整表读 paymentRecord');
});
test('配品销售：合计与明细小计对不上 ⇒ 400（2026-12-08 新增）', async () => {
  const service = createAccessorySaleOrderService({ gateway: makeGateway(), now: () => Date.now() });
  const out = await service.create({
    items: [{ accessoryRecordId: 'a', quantity: 3, amount: 45 }],
    amount: 30, methodRecordId: 'm',
  });
  assert.equal(out.code, 'amount_mismatch', '合计 30 ≠ 明细 45 必须拒绝');
  assert.equal(out.linesTotal, 45);
});

test('配品销售：合计等于明细小计 ⇒ 通过（每行单价×数量自动求和）', async () => {
  const gateway = makeGateway();
  const service = createAccessorySaleOrderService({ gateway, now: () => Date.parse('2026-12-08T06:00:00.000Z') });
  const out = await service.create({
    items: [{ accessoryRecordId: 'a', quantity: 2, amount: 40 }, { accessoryRecordId: 'b', quantity: 1, amount: 15 }],
    amount: 55, methodRecordId: 'm',
  });
  assert.equal(out.ok, true, JSON.stringify(out));
});
