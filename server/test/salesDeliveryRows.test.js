'use strict';

/**
 * 交割单「配品 / 赠品」追加写入件（2026-12-09）。
 * 口径：配品金额必须 > 0；追加不查重；同一 task_id 重放跳过；主表文本/总额累加。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { createSalesDeliveryRowAppender } = require('../src/services/salesDeliveryRowAppender');

const F = V1_BITABLE_SCHEMA.tables;

const harness = () => {
  const calls = { accessory: null, gift: null, updates: [] };
  const gateway = {
    table: (key) => F[key],
    get: async () => ({ record_id: 'sale_1', fields: { [F.salesEntry.fields.accessory]: '棉垫×1', [F.salesEntry.fields.accessoryAmount]: 10, [F.salesEntry.fields.gift]: '' } }),
    update: async (key, id, values) => { calls.updates.push({ key, id, values }); },
    listAll: async (key) => (key === 'accessory' ? [
      { record_id: 'acc_pad', fields: { [F.accessory.fields.name]: '棉垫' } },
      { record_id: 'acc_sock', fields: { [F.accessory.fields.name]: '袜子' } },
    ] : []),
  };
  const storeData = new Map();
  const store = {
    get: async (id) => storeData.get(id) || null,
    create: async (value) => { storeData.set(value.task_id, value); },
  };
  const appender = createSalesDeliveryRowAppender({
    gateway, store,
    accessorySales: { createDetailsForExistingSale: async (input) => { calls.accessory = input; return { ok: true, details: [{ recordId: 'as_new_1' }] }; } },
    giftRecords: { syncForSale: async (input) => { calls.gift = input; return { ok: true, written: input.gifts.length }; } },
  });
  return { appender, calls, storeData };
};

test('追加：配品走 append 模式、赠品也 append；主表文本/配品总额累加', async () => {
  const h = harness();
  const out = await h.appender.appendForSale({
    salesEntryRecordId: 'sale_1', orderNo: 'XSD-20261209-0001', paymentRecordId: 'pay_1', taskId: 'delivery_job_1',
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 2, amount: 20 }],
    giftRows: [{ accessoryRecordId: 'acc_sock', quantity: 1 }],
  });
  assert.equal(out.accessoryTotal, 20);
  assert.equal(h.calls.accessory.append, true, '配品必须是追加模式（不按交易明细复用）');
  assert.equal(h.calls.gift.append, true, '赠品必须是追加模式（不按单号查重）');
  const patch = h.calls.updates.find((item) => item.key === 'salesEntry');
  assert.equal(patch.values.accessory, '棉垫×1、棉垫×2', '配品文本追加');
  assert.equal(patch.values.accessoryAmount, 30, '配品总额 10 + 20');
});

test('配品金额必须 > 0', async () => {
  const h = harness();
  await assert.rejects(() => h.appender.appendForSale({
    salesEntryRecordId: 'sale_1', paymentRecordId: 'pay_1',
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 0 }],
  }), /配品金额必须大于 0/);
  assert.equal(h.calls.accessory, null);
});

test('同一 task_id 重放 ⇒ 跳过（追加模式没有按单查重，靠这个兜幂等）', async () => {
  const h = harness();
  const first = await h.appender.appendForSale({
    salesEntryRecordId: 'sale_1', paymentRecordId: 'pay_1', taskId: 'delivery_job_1',
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 5 }],
  });
  assert.equal(first.skipped, false);
  const second = await h.appender.appendForSale({
    salesEntryRecordId: 'sale_1', paymentRecordId: 'pay_1', taskId: 'delivery_job_1',
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 5 }],
  });
  assert.equal(second.skipped, true);
  assert.equal(second.reused, true);
});
