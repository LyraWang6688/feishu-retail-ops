'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID } = require('../src/config/expenseLedger');
const { parseExpressFee, createPurchaseExpressFeeService } = require('../src/services/purchaseExpressFeeService');

const F = () => V1_BITABLE_SCHEMA.tables.expenseLedger.fields;
const linkCell = (id) => [{ record_ids: [id] }];

test('快递费：空或 0 合法但不写；只接受非负安全整数', () => {
  assert.deepEqual(parseExpressFee(''), { ok: true, value: 0 });
  assert.deepEqual(parseExpressFee(undefined), { ok: true, value: 0 });
  assert.deepEqual(parseExpressFee('0'), { ok: true, value: 0 });
  assert.deepEqual(parseExpressFee('12'), { ok: true, value: 12 });
  assert.deepEqual(parseExpressFee(12), { ok: true, value: 12 });
  for (const bad of ['1.5', '-1', 'abc', '1e3', ' 1 2 ', '99999999999999999999']) {
    assert.equal(parseExpressFee(bad).ok, false, bad);
  }
});

test('快递费：0 不读表不建立费用流水', async () => {
  let calls = 0;
  const gateway = { listAll: async () => { calls += 1; return []; }, create: async () => { calls += 1; } };
  const service = createPurchaseExpressFeeService({ gateway });
  const result = await service.recordForPurchase({ batchRecordId: 'rec_batch', amount: 0, operatorOpenId: 'ou_1' });
  assert.equal(result.skipped, true);
  assert.equal(calls, 0);
});

test('快递费：写 费用类型=快递费、金额整数、关联采购=批次、录入人=当前人（其他列不写）', async () => {
  const calls = [];
  const gateway = {
    listAll: async (tableKey) => { calls.push(['listAll', tableKey]); return []; },
    create: async (tableKey, payload, options) => { calls.push(['create', tableKey, payload, options]); return { recordId: 'rec_fee' }; },
  };
  const service = createPurchaseExpressFeeService({ gateway });
  const result = await service.recordForPurchase({ batchRecordId: 'rec_batch', amount: '23', operatorOpenId: 'ou_1' });
  assert.equal(result.created, true);
  assert.equal(result.recordId, 'rec_fee');
  assert.deepEqual(calls[0], ['listAll', 'expenseLedger']);
  const [kind, tableKey, payload] = calls[1];
  assert.equal(kind, 'create');
  assert.equal(tableKey, 'expenseLedger');
  // gateway.create 要语义键；中文列名只用于 listAll 读回来的 fields
  assert.deepEqual(payload.type, [EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID]);
  assert.equal(payload.amount, 23);
  assert.deepEqual(payload.purchaseBatch, ['rec_batch']);
  assert.ok(Array.isArray(payload.operator) && payload.operator.length === 1);
  for (const key of ['feeDate', 'paymentMethod', 'note', 'salesEntry']) {
    assert.equal(Object.prototype.hasOwnProperty.call(payload, key), false, key + ' 不写');
  }
  for (const key of [F().type, F().amount, F().purchaseBatch, F().operator]) {
    assert.equal(Object.prototype.hasOwnProperty.call(payload, key), false, '不能把中文列名传给 gateway.create: ' + key);
  }
});

test('快递费：同批次同类型已有记录 ⇒ 不重复新建（异步重试 / 重复提交安全）', async () => {
  let created = 0;
  const gateway = {
    listAll: async () => [{ record_id: 'rec_existing', fields: { [F().type]: linkCell(EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID), [F().purchaseBatch]: linkCell('rec_batch') } }],
    create: async () => { created += 1; return { recordId: 'rec_new' }; },
  };
  const service = createPurchaseExpressFeeService({ gateway });
  const result = await service.recordForPurchase({ batchRecordId: 'rec_batch', amount: 23, operatorOpenId: 'ou_1' });
  assert.equal(result.created, false);
  assert.equal(result.recordId, 'rec_existing');
  assert.equal(created, 0);
});

test('快递费：其他批次或其他费用类型不算已记录', async () => {
  let created = 0;
  const gateway = {
    listAll: async () => [
      { record_id: 'rec_other', fields: { [F().type]: linkCell(EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID), [F().purchaseBatch]: linkCell('rec_other_batch') } },
      { record_id: 'rec_other2', fields: { [F().type]: linkCell('rec_other_type'), [F().purchaseBatch]: linkCell('rec_batch') } },
    ],
    create: async () => { created += 1; return { recordId: 'rec_new' }; },
  };
  const service = createPurchaseExpressFeeService({ gateway });
  const result = await service.recordForPurchase({ batchRecordId: 'rec_batch', amount: 23, operatorOpenId: 'ou_1' });
  assert.equal(result.created, true);
  assert.equal(created, 1);
});
