'use strict';

/**
 * 确认单弹窗的配品 / 赠品行（2026-12-09）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SalesCorrectionService } = require('../src/services/salesCorrectionService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { JsonTaskStore } = require('../src/infrastructure/jsonTaskStore');

const F = V1_BITABLE_SCHEMA.tables;
const NOW = Date.parse('2026-12-09T12:00:00+08:00');

const master = (overrides = {}) => ({
  record_id: 'sale_1',
  fields: {
    [F.salesEntry.fields.orderNo]: 'XSD-20261209-0001',
    [F.salesEntry.fields.recordedAt]: NOW - 2 * 60 * 60 * 1000,
    [F.salesEntry.fields.writeStatus]: '成功',
    [F.salesEntry.fields.sender]: [{ id: 'ou_a', name: '甲' }],
    [F.salesEntry.fields.afterSalesCount]: 0,
    [F.salesEntry.fields.afterSalesType]: [],
    [F.salesEntry.fields.gift]: '',
    [F.salesEntry.fields.accessory]: '',
    [F.salesEntry.fields.accessoryAmount]: 0,
    [F.salesEntry.fields.totalAmount]: 180,
    ...overrides,
  },
});

const detailRow = () => ({
  record_id: 'detail_1',
  fields: {
    [F.salesDetail.fields.salesEntry]: [{ record_ids: ['sale_1'] }],
    [F.salesDetail.fields.product]: [{ record_ids: ['prod_1'] }],
    [F.salesDetail.fields.size]: [{ record_ids: ['size_42'] }],
    [F.salesDetail.fields.actualAmount]: 180,
    [F.salesDetail.fields.tradeType]: [],
  },
});

const paymentRow = (id, amount, status) => ({
  record_id: id,
  fields: {
    [F.paymentRecord.fields.salesEntry]: [{ record_ids: ['sale_1'] }],
    [F.paymentRecord.fields.amount]: amount,
    [F.paymentRecord.fields.status]: status,
    [F.paymentRecord.fields.method]: [],
  },
});

const accessorySaleRow = (id, accessoryRecordId, quantity, amount) => ({
  record_id: id,
  fields: {
    [F.accessorySale.fields.payment]: [{ record_ids: ['pay_1'] }],
    [F.accessorySale.fields.item]: [{ record_ids: [accessoryRecordId] }],
    [F.accessorySale.fields.quantity]: quantity,
    [F.accessorySale.fields.amount]: amount,
  },
});

const giftRecordRow = (id, accessoryRecordId, quantity) => ({
  record_id: id,
  fields: {
    [F.giftRecord.fields.salesEntry]: [{ record_ids: ['sale_1'] }],
    [F.giftRecord.fields.gift]: [{ record_ids: [accessoryRecordId] }],
    [F.giftRecord.fields.quantity]: quantity,
  },
});

const accessoryRow = (id, name) => ({ record_id: id, fields: { [F.accessory.fields.name]: name } });

const makeHarness = () => {
  const calls = { accessories: null, gifts: null, deletes: [], creates: [], updates: [] };
  const rows = {
    salesEntry: [master()],
    salesDetail: [detailRow()],
    paymentRecord: [paymentRow('pay_1', 180, '已收款')],
    behavior: [],
    accessorySale: [accessorySaleRow('as_old', 'acc_pad', 1, 10)],
    giftRecord: [giftRecordRow('gift_old', 'acc_sock', 1)],
    accessory: [accessoryRow('acc_pad', '棉垫'), accessoryRow('acc_sock', '袜子')],
  };
  const gateway = {
    table: (key) => F[key],
    get: async (key, id) => (rows[key] || []).find((row) => row.record_id === id) || null,
    listAll: async (key) => rows[key] || [],
    listByFilter: async () => [],
    update: async (key, id, values) => {
      calls.updates.push({ key, id, values });
      const row = (rows[key] || []).find((item) => item.record_id === id);
      if (!row) return;
      const mapped = {};
      for (const [field, value] of Object.entries(values || {})) mapped[F[key]?.fields?.[field] || field] = value;
      row.fields = { ...row.fields, ...mapped };
    },
    create: async (key, values) => {
      calls.creates.push({ key, values });
      const mapped = {};
      for (const [field, value] of Object.entries(values || {})) mapped[F[key]?.fields?.[field] || field] = value;
      const row = { record_id: 'created_' + calls.creates.length, fields: mapped };
      (rows[key] = rows[key] || []).push(row);
      return { recordId: row.record_id };
    },
    deleteBatch: async (key, ids) => {
      calls.deletes.push({ key, ids });
      rows[key] = (rows[key] || []).filter((row) => !ids.includes(row.record_id));
      return ids.map((id) => ({ recordId: id }));
    },
  };
  const followup = {
    listOrders: async () => ({
      methods: ['微信'],
      orders: [{
        record_id: 'sale_1', order_no: 'XSD-20261209-0001', recorded_at: NOW - 2 * 60 * 60 * 1000,
        total_amount: 180, paid_amount: 180, pending_amount: 0, receivable_amount: 180,
        details: [{ record_id: 'detail_1', product: '60182', color: '黑色', size: 42, size_record_id: 'size_42', actual_amount: 180, fulfillment_status: '已交付' }],
        payments: [{ record_id: 'pay_1', amount: 180, status: '已收款', method: '微信' }],
      }],
    }),
    ordersCache: { invalidate() {} },
  };
  const inventory = {
    sizeReferences: {
      resolveLinkedCell: async () => ({ size: 42, recordId: 'size_42' }),
      resolveByNumber: async (size) => ({ recordId: 'size_' + size }),
    },
    correctSaleDetailSize: async () => ({ ok: true }),
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-correction-ga-'));
  const service = new SalesCorrectionService({
    gateway, followup, inventory, now: () => NOW,
    store: new JsonTaskStore({ dir, idField: 'task_id' }), auditDir: dir,
    references: { resolvePaymentMethod: async () => ({ recordId: 'method_wechat' }), resolveSalesTradeType: async () => ({ recordId: 'trade_cash' }) },
    accessorySales: { createDetailsForExistingSale: async (input) => { calls.accessories = input; return { ok: true, details: input.items.map((_, index) => ({ recordId: 'as_new_' + index })) }; } },
    giftRecords: { syncForSale: async (input) => { calls.gifts = input; return { ok: true, written: input.gifts.length }; } },
  });
  return { service, rows, calls, dir };
};

test('list：把本单已有的配品行 / 赠品行带回来（弹窗才能先显示旧行）', async () => {
  const h = makeHarness();
  const { orders } = await h.service.list({ actor: { openId: 'ou_a' } });
  assert.equal(orders.length, 1);
  assert.deepEqual(orders[0].accessory_rows, [{
    recordId: 'as_old', accessoryRecordId: 'acc_pad', name: '棉垫', quantity: 1, amount: 10,
  }]);
  assert.deepEqual(orders[0].gift_rows, [{
    recordId: 'gift_old', accessoryRecordId: 'acc_sock', name: '袜子', quantity: 1,
  }]);
});

test('correct：配品/赠品按行改 —— 先删旧行、再走既有两件写、主表文本与总额同步', async () => {
  const h = makeHarness();
  const result = await h.service.correct({
    submitKey: 'k-1',
    salesEntryRecordId: 'sale_1',
    details: [],
    payments: [],
    accessoryRows: [
      { accessoryRecordId: 'acc_pad', quantity: 2, amount: 20 },
      { accessoryRecordId: 'acc_sock', quantity: 3, amount: 15 },
    ],
    giftRows: [{ recordId: 'acc_sock', quantity: 2 }],
  }, { actor: { openId: 'ou_a' }, requestId: 'req-1' });

  const deleted = h.calls.deletes.map((item) => item.key + ':' + item.ids.join(','));
  assert.ok(deleted.includes('accessorySale:as_old'), '旧配品行必须先删掉');
  assert.ok(deleted.includes('giftRecord:gift_old'), '旧赠品行必须先删掉');

  assert.equal(h.calls.accessories.paymentRecordId, 'pay_1', '配品行挂在本单的 S交易明细上');
  assert.deepEqual(h.calls.accessories.items, [
    { accessoryRecordId: 'acc_pad', quantity: 2, amount: 20 },
    { accessoryRecordId: 'acc_sock', quantity: 3, amount: 15 },
  ]);
  assert.equal(h.calls.gifts.orderNo, 'XSD-20261209-0001');
  assert.deepEqual(h.calls.gifts.gifts, [{ recordId: 'acc_sock', quantity: 2 }]);

  const masterUpdate = h.calls.updates.find((item) => item.key === 'salesEntry');
  assert.ok(masterUpdate, '主表必须更新（文本 / 配品总额）');
  assert.equal(masterUpdate.values.accessory, '棉垫×2、袜子×3');
  assert.equal(masterUpdate.values.accessoryAmount, 35);
  assert.equal(masterUpdate.values.gift, '袜子×2');
  assert.equal(result.total_amount, 180);
});

test('correct：合计 = 货品实收 + 配品总额；差额落「未收款」', async () => {
  const h = makeHarness();
  await h.service.correct({
    submitKey: 'k-2',
    salesEntryRecordId: 'sale_1',
    details: [],
    payments: [],
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 40 }],
  }, { actor: { openId: 'ou_a' }, requestId: 'req-2' });

  const pending = h.calls.creates.find((item) => item.key === 'paymentRecord');
  assert.ok(pending, '差额（40）要落成一条未收款');
  assert.equal(pending.values.amount, 40);
  assert.equal(pending.values.status, '未收款');
});

test('correct：内容没变 ⇒ 不删不写（只报「没有需要修改的内容」）', async () => {
  const h = makeHarness();
  // 主表文本/总额本来就和这两行一致（真实数据里是先写行、再同步文本）
  h.rows.salesEntry[0].fields[F.salesEntry.fields.accessory] = '棉垫×1';
  h.rows.salesEntry[0].fields[F.salesEntry.fields.gift] = '袜子×1';
  h.rows.salesEntry[0].fields[F.salesEntry.fields.accessoryAmount] = 10;
  await assert.rejects(() => h.service.correct({
    submitKey: 'k-3',
    salesEntryRecordId: 'sale_1',
    details: [],
    payments: [],
    accessoryRows: [{ accessoryRecordId: 'acc_pad', quantity: 1, amount: 10 }],
    giftRows: [{ recordId: 'acc_sock', quantity: 1 }],
  }, { actor: { openId: 'ou_a' }, requestId: 'req-3' }), /没有需要修改/);
  assert.equal(h.calls.accessories, null, '没变就不许写配品');
  assert.equal(h.calls.gifts, null, '没变就不许写赠品');
  assert.equal(h.calls.deletes.length, 0, '没变就不许删行');
});
