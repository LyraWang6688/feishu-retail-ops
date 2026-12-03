'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCustomerFundsService } = require('../src/services/customerFundsService');
const { CUSTOMER_FUNDS_TABLE } = require('../src/config/customerFunds');

const F = CUSTOMER_FUNDS_TABLE.fields;
const R = CUSTOMER_FUNDS_TABLE.readOnlyFields;
const row = (id, fields) => ({ record_id: id, fields });
const baseFields = (customer, type, amount, impact, direction) => ({
  [F.customer]: customer,
  [F.contact]: customer === '宁宁' ? '13800000000' : '',
  [F.transactionId]: 'TX-' + customer + '-' + type,
  [F.businessType]: type,
  [F.occurredAt]: 1760000000000,
  [F.paymentStatus]: type === '客户留存款' ? '已留存' : '未收款',
  [F.originalAmount]: amount,
  [F.openAmount]: amount,
  [F.settleStatus]: '未结清',
  [R.unpaidAmount.name]: type === '客户未付款' ? amount : 0,
  [R.depositAmount.name]: type === '客户留存款' ? amount : 0,
  [R.balanceImpact.name]: impact,
  [R.direction.name]: direction,
});

test('客户往来：空客户归入未填写客户，汇总未付款/留存款/净额', async () => {
  const gateway = {
    async listAll() {
      return [
        row('r1', baseFields('宁宁', '客户未付款', 400, -400, '客户未付款')),
        row('r2', baseFields('', '客户留存款', 79, 79, '客户留存款')),
        row('r3', baseFields('', '客户留存款', 298, 298, '客户留存款')),
      ];
    },
  };
  const service = createCustomerFundsService({ gateway });
  const result = await service.list();
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows.find((row) => row.customer === '宁宁').contact, '13800000000');
  assert.equal(result.totals.unpaidAmount, 400);
  assert.equal(result.totals.depositAmount, 377);
  assert.equal(result.totals.balanceImpact, -23);
  assert.deepEqual(result.customers.map((item) => item.label), ['宁宁', '未填写客户']);
  assert.equal(result.customers[1].count, 2);
});

test('客户往来：保存客户姓名和联系方式', async () => {
  const calls = [];
  const gateway = {
    async get(tableKey, id) { calls.push({ kind: 'get', tableKey, id }); return { record_id: id, fields: {} }; },
    async update(tableKey, id, fields) { calls.push({ kind: 'update', tableKey, id, fields }); },
  };
  const service = createCustomerFundsService({ gateway });
  const result = await service.updateCustomer('rec1', '  宁宁  ', ' 13800000000 ');
  assert.deepEqual(result, { recordId: 'rec1', customer: '宁宁', contact: '13800000000' });
  assert.deepEqual(calls[1], { kind: 'update', tableKey: 'customerFunds', id: 'rec1', fields: { customer: '宁宁', contact: '13800000000' } });
});

test('客户往来：姓名/联系方式超过 50 字拒绝写入', async () => {
  const service = createCustomerFundsService({ gateway: { async get() { return {}; } } });
  await assert.rejects(service.updateCustomer('rec1', '客'.repeat(51)), /50/);
  await assert.rejects(service.updateCustomer('rec1', '宁宁', '1'.repeat(51)), /联系方式/);
});
