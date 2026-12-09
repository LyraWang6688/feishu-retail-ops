'use strict';

/**
 * 交割单页付款写库（SalesDeliveryPaymentService）验收。
 * 口径：付清改原未收款；没付清新增已收款 + 原未收款改剩余；券沿用待平台结算。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { createSalesDeliveryPaymentService } = require('../src/services/salesDeliveryPaymentService');
const { DELIVERY_PAYMENT, UNPAID_PAYMENT_STATUS } = require('../src/config/salesDeliveryPage');

const link = [{ record_ids: ['order_1'] }];
const pending = (id, amount) => ({
  record_id: id,
  fields: {
    [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.salesEntry]: link,
    [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.status]: [UNPAID_PAYMENT_STATUS],
    [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.amount]: amount,
  },
});
const paid = (id, amount) => ({
  record_id: id,
  fields: {
    [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.salesEntry]: link,
    [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.status]: [DELIVERY_PAYMENT.paidStatus],
    [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.amount]: amount,
  },
});

const harness = ({ rows, methods = {}, voucherMethods = new Set(), rowAppender = null } = {}) => {
  const writes = [];
  const updates = [];
  const creates = [];
  const records = rows || [pending('pay_pending', 220)];
  const gateway = {
    get: async (key, id) => (key === 'salesEntry' ? {
      record_id: id,
      fields: { [V1_BITABLE_SCHEMA.tables.salesEntry.fields.writeStatus]: '成功' },
    } : null),
    update: async (key, id, fields) => {
      updates.push({ key, id, fields });
      // 真库语义：更新后读出来就是新值（共用件第二轮会再读一次）。
      const target = records.find((record) => record.record_id === id);
      if (target && key === 'paymentRecord') Object.assign(target.fields, fields);
      return { recordId: id };
    },
    create: async (key, fields) => {
      creates.push({ key, fields });
      // 让共用件第二轮读得到这条新行（真库语义：写进去就能读出来）。
      if (key === 'paymentRecord') records.push({ record_id: 'created_' + creates.length, fields });
      return { recordId: 'created_' + creates.length };
    },
    table: (key) => V1_BITABLE_SCHEMA.tables[key],
    listAll: async (key) => (key === 'paymentRecord' ? records : []),
  };
  const payments = {
    recordsForSale: async () => records,
    references: {
      resolvePaymentMethod: async (name) => ({
        recordId: `method_${name}`,
        record: { fields: { [V1_BITABLE_SCHEMA.tables.paymentMethod.fields.voucher]: voucherMethods.has(name) ? [{ record_ids: ['voucher_1'] }] : [] } },
      }),
    },
    collectPendingReceipt: async (id, input) => {
      writes.push({ action: 'collect', id, input });
      // 真库语义：核销后这条就从「未收款」变成「已收款」。
      const target = records.find((record) => record.record_id === id);
      if (target) {
        target.fields[V1_BITABLE_SCHEMA.tables.paymentRecord.fields.status] = [DELIVERY_PAYMENT.paidStatus];
        target.fields[V1_BITABLE_SCHEMA.tables.paymentRecord.fields.amount] = input.amount;
      }
      return { recordId: id };
    },
    record: async (input) => {
      writes.push({ action: 'create', input });
      records.push({
        record_id: 'pay_new_' + writes.length,
        fields: {
          [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.salesEntry]: link,
          [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.status]: [DELIVERY_PAYMENT.paidStatus],
          [V1_BITABLE_SCHEMA.tables.paymentRecord.fields.amount]: input.amount,
        },
      });
      return { recordId: 'pay_new_' + writes.length };
    },
  };
  const storeData = new Map();
  const store = {
    get: async (id) => storeData.get(id) || null,
    create: async (value) => { storeData.set(value.task_id, { ...value }); },
    update: async (id, patch) => { storeData.set(id, { ...(storeData.get(id) || {}), ...patch }); },
  };
  const service = createSalesDeliveryPaymentService({ gateway, payments, store, now: () => 1700000000000, rowAppender });
  return { service, writes, updates, creates, storeData };
};

test('AC-DP1 付清（非券）：改原未收款记录，不新增记录', async () => {
  const { service, writes, updates } = harness();
  const result = await service.pay({ salesEntryRecordId: 'order_1', payments: [{ method: '微信扫码', amount: 220 }], requestId: '11111111-1111-4111-8111-111111111111' });
  assert.equal(result.recordId, 'pay_pending');
  assert.equal(result.pendingAmount, 0);
  assert.equal(result.status, DELIVERY_PAYMENT.paidStatus);
  assert.equal(result.written.length, 1);
  assert.equal(writes.filter((item) => item.action === 'create').length, 0);
  assert.equal(writes.filter((item) => item.action === 'collect').length, 1);
  assert.equal(writes.find((item) => item.action === 'collect').input.amount, 220);
});

test('AC-DP2 多种方式拆分付清：第1行改未收款、其后各新建一条', async () => {
  const { service, writes, updates } = harness();
  const result = await service.pay({
    salesEntryRecordId: 'order_1',
    payments: [{ method: '现金', amount: 100 }, { method: '微信', amount: 120 }],
    requestId: '22222222-2222-4222-8222-222222222222',
  });
  assert.equal(result.pendingAmount, 0);
  assert.equal(result.written.length, 2);
  assert.equal(writes.filter((item) => item.action === 'collect').length, 1);
  assert.equal(writes.find((item) => item.action === 'collect').input.amount, 100);
  assert.equal(writes.filter((item) => item.action === 'create').length, 1);
  assert.equal(writes.find((item) => item.action === 'create').input.amount, 120);
  // 2026-12-08 线上回归：第 1 行金额 ≠ 待收时，必须先把未收款行金额改成这一行（否则 collect 拒绝）
  assert.ok(updates.some((item) => item.fields && item.fields.amount === 100), '未收款行金额要先改成第 1 行的金额');
});

test('AC-DP3 付清（团购券）：原未收款改待平台结算，不写收款日/方向', async () => {
  const { service, writes, updates } = harness({ voucherMethods: new Set(['抖音代金券（89.9）']) });
  const result = await service.pay({ salesEntryRecordId: 'order_1', payments: [{ method: '抖音代金券（89.9）', amount: 220 }], requestId: '33333333-3333-4333-8333-333333333333' });
  assert.equal(result.status, DELIVERY_PAYMENT.platformPendingStatus);
  assert.equal(writes.filter((item) => item.action === 'collect').length, 0);
  // 共用件会先把未收行对齐应收（多一次 amount 更新）——判据落在「状态只改一次」与「不写日期/方向」。
  const statusUpdates = updates.filter((item) => item.fields && item.fields.status === DELIVERY_PAYMENT.platformPendingStatus);
  assert.equal(statusUpdates.length, 1);
  assert.equal(statusUpdates[0].fields.receivedAt, undefined);
  assert.equal(statusUpdates[0].fields.tradeDirection, undefined);
  assert.equal(updates.filter((item) => item.fields && ('receivedAt' in item.fields || 'tradeDirection' in item.fields)).length, 0);
});

test('AC-DP4 多条未收款 / 超过待付：写之前拒绝', async () => {
  const multiple = harness({ rows: [pending('a', 100), pending('b', 100)] });
  await assert.rejects(() => multiple.service.pay({ salesEntryRecordId: 'order_1', payments: [{ method: '现金', amount: 50 }], requestId: '44444444-4444-4444-8444-444444444444' }), /多条待收款/);
  const over = harness();
  await assert.rejects(() => over.service.pay({ salesEntryRecordId: 'order_1', payments: [{ method: '现金', amount: 300 }], requestId: '55555555-5555-4555-8555-555555555555' }), /收款合计超过应收/);
  assert.equal(over.writes.length, 0);
});

test('AC-DP5 部分收款：差额留一条未收（不再要求一分不差）', async () => {
  const h = harness();
  const result = await h.service.pay({ salesEntryRecordId: 'order_1', payments: [{ method: '现金', amount: 100 }], requestId: '66666666-6666-4666-8666-666666666666' });
  assert.equal(result.pendingAmount, 120, '未收 = 220 - 100');
  assert.equal(result.written.length, 1);
  const remainder = h.creates.find((item) => item.key === 'paymentRecord');
  assert.ok(remainder, '差额要新建一条未收');
  assert.equal(remainder.fields.amount, 120);
  assert.equal(remainder.fields.status, '未收款');
});

test('AC-DP6 配品加钱：应收 = 原未收 + 配品总额；配品行走 append 写入件', async () => {
  const calls = { accessoryRows: null };
  const rowAppender = {
    normalizeAccessoryRows: (rows) => (rows || []).map((row) => ({ ...row, quantity: Number(row.quantity), amount: Number(row.amount) })),
    normalizeGiftRows: (rows) => rows || [],
    appendForSale: async (input) => { calls.append = input; return { ok: true }; },
  };
  const h = harness({ rowAppender });
  const result = await h.service.pay({
    salesEntryRecordId: 'order_1',
    payments: [{ method: '现金', amount: 255 }],
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 35 }],
    requestId: '77777777-7777-4777-8777-777777777777',
  });
  assert.equal(result.pendingAmount, 0, '收齐了就没有未收');
  assert.equal(calls.append.paymentRecordId, 'pay_pending', '配品行挂在未收款那条 S 交易明细上');
  assert.deepEqual(calls.append.accessoryRows, [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 35 }]);
  // 先抬未收 = 220 + 35 = 255
  assert.ok(h.updates.some((item) => item.fields && item.fields.amount === 255), '未收行要先抬到应收 255');
});

test('AC-DP7 一分钱不收、只加配品：应收留在未收行', async () => {
  const rowAppender = {
    normalizeAccessoryRows: (rows) => rows || [],
    normalizeGiftRows: (rows) => rows || [],
    appendForSale: async () => ({ ok: true }),
  };
  const h = harness({ rowAppender });
  const result = await h.service.pay({
    salesEntryRecordId: 'order_1',
    payments: [],
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 35 }],
    requestId: '88888888-8888-4888-8888-888888888888',
  });
  assert.equal(result.pendingAmount, 255);
  assert.equal(result.written.length, 0, '没有收款行就不核销');
  assert.equal(h.writes.filter((item) => item.action === 'collect').length, 0);
});

test('AC-DP8 配品金额为 0 ⇒ 写之前拒绝（业务负责人口径：配品必须有金额）', async () => {
  const rowAppender = {
    normalizeAccessoryRows: (rows) => (rows || []).map((row) => {
      if (!(Number(row.amount) > 0)) throw new Error('配品金额必须大于 0');
      return row;
    }),
    normalizeGiftRows: (rows) => rows || [],
    appendForSale: async () => ({ ok: true }),
  };
  const h = harness({ rowAppender });
  await assert.rejects(() => h.service.pay({
    salesEntryRecordId: 'order_1',
    payments: [{ method: '现金', amount: 255 }],
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 0 }],
    requestId: '99999999-9999-4999-8999-999999999999',
  }), /配品金额必须大于 0/);
  assert.equal(h.writes.length, 0, '拒绝时一笔都不写');
});
