'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { RetainedDeductionService } = require('../src/services/retainedDeductionService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const table = (key) => V1_BITABLE_SCHEMA.tables[key];
const linkIds = (value) => (Array.isArray(value) ? value : [])
  .flatMap((item) => (typeof item === 'string' ? [item] : (item?.record_ids || [])));
const P = table('paymentRecord').fields;
const S = table('salesEntry').fields;
const D = table('salesDetail').fields;

const fakeGateway = () => {
  const tables = {
    salesEntry: [{ record_id: 'orig_entry', fields: { [S.orderNo]: 'XSD-ORIG' } }],
    salesDetail: [],
    paymentRecord: [{
      record_id: 'retained_1',
      fields: {
        [P.salesEntry]: [{ record_ids: ['orig_entry'] }],
        [P.amount]: 79,
        [P.status]: '已留存',
      },
    }],
    sizeManagement: [{ record_id: 'size_40', fields: { 尺码: 40 } }],
    product: [{ record_id: 'new_product', fields: { 货号: 'NEW-1' } }],
    paymentMethod: [
      { record_id: 'method_cash', fields: { 交易方式: '现金' } },
      { record_id: 'method_refund', fields: { 交易方式: '微信' } },
    ],
  };
  let seq = 0;
  const physical = (key, fields) => Object.fromEntries(Object.entries(fields).map(([field, value]) => [table(key).fields[field] || field, value]));
  return {
    tables,
    table,
    async get(key, id) { return (tables[key] || []).find((row) => row.record_id === id) || null; },
    async listAll(key) { return tables[key] || []; },
    async create(key, fields) {
      seq += 1;
      const row = { record_id: key + '_new_' + seq, fields: physical(key, fields) };
      tables[key].push(row);
      return { recordId: row.record_id, record: row };
    },
    async update(key, id, patch) {
      const row = (tables[key] || []).find((item) => item.record_id === id);
      if (!row) throw new Error('missing ' + key + ':' + id);
      Object.assign(row.fields, physical(key, patch));
      return row;
    },
  };
};

const serviceOf = (gateway, dir, extra = {}) => new RetainedDeductionService({
  ...extra,
  gateway,
  dir,
  now: () => 1796000000000,
  references: { resolveBehavior: async () => ({ recordId: 'behavior_cash' }) },
  inventory: { applyChange: async () => ({ ok: true }) },
  paymentMethods: {
    listWithVouchers: async () => ({
      detailed: [
        { name: '现金', recordId: 'method_cash', refundable: true, record: { fields: {} } },
        { name: '微信', recordId: 'method_refund', refundable: true, record: { fields: {} } },
      ],
    }),
  },
});

const payload = (overrides = {}) => ({
  requestId: '11111111-1111-4111-8111-111111111111',
  retainedPaymentRecordId: 'retained_1',
  newProductRecordId: 'new_product',
  newSize: 40,
  newAmount: 200,
  diffPaymentMethod: '现金',
  remainderMode: '',
  ...overrides,
});

test('留存抵扣：新单更贵，原留存改已抵扣并关联两单，新单补差价', async () => {
  const gateway = fakeGateway();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-deduction-'));
  const service = serviceOf(gateway, dir);
  const result = await service.execute(payload());
  assert.equal(result.diff, 121);
  assert.equal(result.usedAmount, 79);
  assert.equal(result.newDetailId, gateway.tables.salesDetail[0].record_id);
  assert.equal(result.newEntryId, gateway.tables.salesEntry[1].record_id);
  const retained = gateway.tables.paymentRecord.find((row) => row.record_id === 'retained_1');
  assert.equal(retained.fields[P.amount], 79);
  assert.equal(retained.fields[P.status], '已抵扣');
  // 2026-12-10：收付日 = 实际抵扣当天（客户往来的结清日跟着它）。
  assert.equal(retained.fields[P.receivedAt], 1796000000000);
  assert.deepEqual(retained.fields[P.salesEntry], ['orig_entry', result.newEntryId]);
  const diff = gateway.tables.paymentRecord.find((row) => row.fields[P.amount] === 121);
  assert.equal(diff.fields[P.status], '已收款');
  assert.deepEqual(diff.fields[P.salesEntry], [result.newEntryId]);
  const entry = gateway.tables.salesEntry.find((row) => row.record_id === result.newEntryId);
  assert.equal(entry.fields[S.totalAmount], 200);
  assert.equal(entry.fields[S.writeStatus], '成功');
  assert.equal(result.orderNo.endsWith('-01'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('留存抵扣：新单更便宜，剩余退款只关联原单', async () => {
  const gateway = fakeGateway();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-deduction-'));
  const service = serviceOf(gateway, dir);
  const result = await service.execute(payload({ newAmount: 50, diffPaymentMethod: '微信', remainderMode: 'refund' }));
  assert.equal(result.diff, -29);
  assert.equal(result.remainAmount, 29);
  const retained = gateway.tables.paymentRecord.find((row) => row.record_id === 'retained_1');
  assert.equal(retained.fields[P.amount], 50);
  assert.equal(retained.fields[P.status], '已抵扣');
  const refund = gateway.tables.paymentRecord.find((row) => row.fields[P.status] === '已退款');
  assert.equal(refund.fields[P.amount], 29);
  assert.deepEqual(refund.fields[P.salesEntry], ['orig_entry']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('留存抵扣：剩余继续留存，留存在原单下重新生成', async () => {
  const gateway = fakeGateway();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-deduction-'));
  const service = serviceOf(gateway, dir);
  const result = await service.execute(payload({ newAmount: 50, diffPaymentMethod: '', remainderMode: 'retained' }));
  assert.equal(result.money.mode, 'retained');
  const retainedRows = gateway.tables.paymentRecord.filter((row) => row.fields[P.status] === '已留存');
  assert.equal(retainedRows.length, 1);
  assert.equal(retainedRows[0].fields[P.amount], 29);
  assert.deepEqual(retainedRows[0].fields[P.salesEntry], ['orig_entry']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('留存抵扣：金额相等不建额外收款/退款行', async () => {
  const gateway = fakeGateway();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-deduction-'));
  const service = serviceOf(gateway, dir);
  const result = await service.execute(payload({ newAmount: 79, diffPaymentMethod: '' }));
  assert.equal(result.diff, 0);
  assert.equal(result.money, null);
  assert.equal(gateway.tables.paymentRecord.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
test('留存抵扣：共享取号器传号 ⇒ 新单用预占号，不读销售主表取最大号', async () => {
  const gateway = fakeGateway();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-deduction-'));
  let salesEntryListAll = 0;
  const originalListAll = gateway.listAll;
  gateway.listAll = async (key) => {
    if (key === 'salesEntry') salesEntryListAll += 1;
    return originalListAll(key);
  };
  const service = serviceOf(gateway, dir, {
    orderNoAllocator: async () => ({ orderNo: 'XSD-20261204-0088', sequence: 88 }),
  });
  try {
    const result = await service.execute(payload());
    assert.equal(result.orderNo, 'XSD-20261204-0088');
    const entry = gateway.tables.salesEntry.find((row) => row.record_id === result.newEntryId);
    assert.equal(entry.fields[S.orderNo], 'XSD-20261204-0088');
    assert.equal(salesEntryListAll, 0, '预占号路径不许读销售主表');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
