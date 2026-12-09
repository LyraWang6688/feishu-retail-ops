'use strict';

/**
 * 「差额落未收」共用件（2026-12-09 收口）。
 * 判据：确认单 / 交割单付款 / 交割单交付都必须走这一份实现（源码哨兵见文末）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { syncUnpaidRow } = require('../src/services/unpaidRow');
// 状态值/文案由调用方（配置）传；用例里显式给，和三个调用方一致。
const OPTIONS = {
  statuses: { unpaid: '未收款', refunded: '已退款', retained: '已留存' },
  tradeDirection: '收入',
  multiplePendingError: '存在多条待收款记录，请先人工核对',
};
const sync = (input) => syncUnpaidRow({ ...OPTIONS, ...input });

const F = V1_BITABLE_SCHEMA.tables.paymentRecord.fields;
const link = [{ record_ids: ['sale_1'] }];

const harness = (rows = []) => {
  const writes = { updates: [], creates: [] };
  const gateway = {
    table: () => V1_BITABLE_SCHEMA.tables.paymentRecord,
    listAll: async () => rows,
    update: async (key, id, fields) => { writes.updates.push({ id, fields }); },
    create: async (key, fields) => { writes.creates.push({ fields }); return { recordId: 'created_1' }; },
  };
  return { gateway, writes };
};

const row = (id, status, amount) => ({
  record_id: id,
  fields: { [F.salesEntry]: link, [F.status]: [status], [F.amount]: amount },
});

test('已有一条未收 ⇒ 改成差额，不新建', async () => {
  const h = harness([row('p1', '未收款', 220)]);
  const out = await sync({ gateway: h.gateway, salesEntryRecordId: 'sale_1', receivable: 220 });
  assert.equal(out.created, false);
  assert.equal(out.recordId, 'p1');
  assert.equal(h.writes.creates.length, 0);
  assert.deepEqual(h.writes.updates[0], { id: 'p1', fields: { amount: 220 } });
});

test('已收 100、应收 300 ⇒ 未收行改成 200', async () => {
  const h = harness([row('p1', '未收款', 220), row('p2', '已收款', 100)]);
  const out = await sync({ gateway: h.gateway, salesEntryRecordId: 'sale_1', receivable: 300 });
  assert.equal(out.amount, 200);
  assert.equal(h.writes.updates[0].fields.amount, 200);
  assert.equal(h.writes.creates.length, 0);
});

test('没有未收行、又有欠款 ⇒ 新建一条（已付清的单加配品 = 又欠钱了）', async () => {
  const h = harness([]);
  const out = await sync({ gateway: h.gateway, salesEntryRecordId: 'sale_1', receivable: 35 });
  assert.equal(out.created, true);
  assert.equal(out.recordId, 'created_1');
  assert.equal(h.writes.creates[0].fields.amount, 35);
  assert.equal(h.writes.creates[0].fields.status, '未收款');
});

test('收齐了 ⇒ 差额 0，把未收行金额改成 0（不凭空删行；与确认单原行为一致）', async () => {
  const h = harness([row('p1', '未收款', 220), row('p2', '已收款', 220)]);
  const out = await sync({ gateway: h.gateway, salesEntryRecordId: 'sale_1', receivable: 220 });
  assert.equal(h.writes.updates[0].fields.amount, 0);
  assert.equal(out.amount, 0);
});

test('多条未收 ⇒ 报错，绝不猜', async () => {
  const h = harness([row('p1', '未收款', 10), row('p2', '未收款', 20)]);
  await assert.rejects(() => sync({ gateway: h.gateway, salesEntryRecordId: 'sale_1', receivable: 30 }), /多条待收款/);
  assert.equal(h.writes.updates.length, 0);
  assert.equal(h.writes.creates.length, 0);
});

test('已退款 / 已留存 不算已收（与确认单口径一致）', async () => {
  const h = harness([row('p1', '未收款', 0), row('p2', '已退款', 50), row('p3', '已留存', 30)]);
  const out = await sync({ gateway: h.gateway, salesEntryRecordId: 'sale_1', receivable: 100 });
  assert.equal(out.amount, 100);
});

test('源码哨兵：确认单 / 交割单付款 / 交割单交付 都走同一份实现', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'src/services', file), 'utf8');
  for (const file of ['salesCorrectionService.js', 'salesDeliveryPaymentService.js', 'salesDeliveryService.js']) {
    assert.match(read(file), /require\(['"]\.\/unpaidRow['"]\)/, file + ' 必须复用 unpaidRow 共用件');
    assert.match(read(file), /syncUnpaidRow\(/, file + ' 必须调用 syncUnpaidRow');
  }
});
