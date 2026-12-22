'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SalesCorrectionService, shanghaiStartOfWindow, personOpenIds } = require('../src/services/salesCorrectionService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { JsonTaskStore } = require('../src/infrastructure/jsonTaskStore');

const F = V1_BITABLE_SCHEMA.tables;
const NOW = Date.parse('2026-11-28T10:00:00+08:00');
const master = (id, overrides = {}) => ({
  record_id: id,
  fields: {
    [F.salesEntry.fields.orderNo]: 'XSD-20261128-0001',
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
const detail = (id, overrides = {}) => ({
  record_id: id,
  fields: {
    [F.salesDetail.fields.salesEntry]: [{ record_ids: ['sale_1'] }],
    [F.salesDetail.fields.product]: [{ record_ids: ['prod_1'] }],
    [F.salesDetail.fields.size]: [{ record_ids: ['size_42'] }],
    [F.salesDetail.fields.actualAmount]: 180,
    [F.salesDetail.fields.tradeType]: [],
    ...overrides,
  },
});
const payment = (id, amount = 180, status = '已收款') => ({
  record_id: id,
  fields: { [F.paymentRecord.fields.salesEntry]: [{ record_ids: ['sale_1'] }], [F.paymentRecord.fields.amount]: amount, [F.paymentRecord.fields.status]: status, [F.paymentRecord.fields.method]: [] },
});

const makeHarness = () => {
  const writes = [];
  const rows = { salesEntry: [master('sale_1')], salesDetail: [detail('detail_1')], paymentRecord: [payment('pay_1')], behavior: [] };
  const gateway = {
    table: (key) => F[key],
    get: async (key, id) => (rows[key] || []).find((row) => row.record_id === id) || null,
    listAll: async (key) => rows[key] || [],
    update: async (key, id, values) => {
      writes.push({ op: 'update', key, id, values });
      const row = (rows[key] || []).find((item) => item.record_id === id);
      if (row) {
        const mapped = {};
        for (const [field, value] of Object.entries(values || {})) mapped[F[key]?.fields?.[field] || field] = value;
        row.fields = { ...row.fields, ...mapped };
      }
    },
    create: async (key, values) => { writes.push({ op: 'create', key, values }); return { recordId: 'created_1' }; },
    delete: async (key, id) => { writes.push({ op: 'delete', key, id }); },
  };
  const baseOrder = {
    record_id: 'sale_1', order_no: 'XSD-20261128-0001', recorded_at: NOW - 2 * 60 * 60 * 1000,
    total_amount: 180, paid_amount: 180, pending_amount: 0, receivable_amount: 180,
    details: [{ record_id: 'detail_1', product: '60182', color: '黑色', size: 42, size_record_id: 'size_42', actual_amount: 180, fulfillment_status: '已交付' }],
    payments: [{ record_id: 'pay_1', amount: 180, status: '已收款', method: '微信' }],
  };
  const followup = {
    listOrders: async () => ({ orders: [baseOrder], methods: ['微信', '支付宝'] }),
    ordersCache: { invalidate() {} },
  };
  const inventory = {
    sizeReferences: {
      resolveLinkedCell: async (cell) => ({ size: 42, recordId: (cell || [])[0]?.record_ids?.[0] || '' }),
      resolveByNumber: async (size) => ({ recordId: 'size_' + size }),
    },
    correctSaleDetailSize: async (input) => ({ inventory: 'row_swapped', ledger: 'updated', input }),
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-correction-'));
  const service = new SalesCorrectionService({
    gateway, followup, inventory, now: () => NOW,
    store: new JsonTaskStore({ dir, idField: 'task_id' }), auditDir: dir,
    references: { resolvePaymentMethod: async () => ({ recordId: 'method_wechat' }), resolveSalesTradeType: async () => ({ recordId: 'trade_cash' }) },
  });
  return { service, gateway, rows, writes, dir };
};

test('确认单：只列 5 天、写入成功、无售后，并区分本人/管理员', async () => {
  const h = makeHarness();
  const own = await h.service.list({ actor: { openId: 'ou_a' } });
  assert.equal(own.orders.length, 1);
  assert.equal(own.orders[0].can_edit, true);
  assert.equal(own.orders[0].editable, true);

  const other = await h.service.list({ actor: { openId: 'ou_b' } });
  assert.equal(other.orders[0].can_edit, false);

  const admin = await h.service.list({ actor: { roleNames: ['管理员'] } });
  assert.equal(admin.orders[0].can_edit, true);

  h.rows.salesEntry[0].fields[F.salesEntry.fields.recordedAt] = NOW - 6 * 24 * 60 * 60 * 1000;
  assert.equal((await h.service.list({ actor: { openId: 'ou_a' } })).orders.length, 0);

  h.rows.salesEntry[0].fields[F.salesEntry.fields.recordedAt] = NOW - 2 * 60 * 60 * 1000;
  h.rows.salesEntry[0].fields[F.salesEntry.fields.afterSalesCount] = 1;
  const blocked = await h.service.list({ actor: { openId: 'ou_a' } });
  assert.equal(blocked.orders[0].editable, false);
  assert.deepEqual(blocked.orders[0].blocked_reasons, ['after_sales']);
});

test('确认单：金额更正原地改明细 + 主表总额', async () => {
  const h = makeHarness();
  const result = await h.service.correct({
    submitKey: 'correction-key-1',
    salesEntryRecordId: 'sale_1',
    details: [{ recordId: 'detail_1', size: 42, actualAmount: '150' }],
    payments: [{ recordId: 'pay_1', method: '微信', amount: '150' }],
    gift: '袜子',
    accessory: '',
    accessoryTotal: '0',
  }, { actor: { openId: 'ou_a' }, requestId: 'req-1' });
  assert.equal(result.ok, true);
  assert.ok(h.writes.some((write) => write.key === 'salesDetail' && write.id === 'detail_1' && String(write.values.actualAmount) === '150'));
  assert.ok(h.writes.some((write) => write.key === 'salesEntry' && write.id === 'sale_1' && write.values.totalAmount === 150));
  assert.ok(h.writes.some((write) => write.key === 'salesEntry' && write.id === 'sale_1' && write.values.gift === '袜子'));
  assert.equal(h.writes.some((write) => write.key === 'salesDetail' && ('fulfillmentStatus' in (write.values || {}) || 'deliveredAt' in (write.values || {}))), false, '只改金额不动履约状态/交付日');
});

test('确认单：同 submitKey 重放不重复写；窗口按上海自然日计算', async () => {
  const h = makeHarness();
  const payload = {
    submitKey: 'correction-key-2', salesEntryRecordId: 'sale_1',
    details: [{ recordId: 'detail_1', size: 42, actualAmount: '150' }],
    payments: [{ recordId: 'pay_1', method: '微信', amount: '150' }], gift: '', accessory: '', accessoryTotal: '0',
  };
  await h.service.correct(payload, { actor: { openId: 'ou_a' } });
  const before = h.writes.length;
  const replay = await h.service.correct(payload, { actor: { openId: 'ou_a' } });
  assert.equal(replay.ok, true);
  assert.equal(h.writes.length, before);
  assert.equal(shanghaiStartOfWindow(NOW, 5), Date.parse('2026-11-24T00:00:00+08:00'));
  assert.deepEqual(personOpenIds([{ id: 'ou_a' }, { open_id: 'ou_b' }]), ['ou_a', 'ou_b']);
});

const makeSize43Harness = (refresh) => {
  const h = makeHarness();
  const DF = F.salesDetail.fields;
  h.rows.salesDetail[0].fields[DF.size] = [{ record_ids: ['size_43'] }];
  h.rows.behavior.push({ record_id: 'beh_cash', fields: { [F.behavior.fields.code]: 'SALE_CASH' } });
  h.rows.salesDetail[0].fields[DF.tradeType] = [{ record_ids: ['beh_cash'] }];
  h.service.inventory.sizeReferences.resolveLinkedCell = async (cell) => {
    const id = (cell || [])[0]?.record_ids?.[0] || '';
    return { size: Number(id.replace('size_', '')), recordId: id };
  };
  h.service.scanPageService = { lookup: async () => ({
    number: '33772-2|黑色|男', rows: [{ size_text: '42', total: 1 }, { size_text: '43', total: 0 }],
    columns: [], sizes_degraded: false,
  }) };
  const calls = [];
  h.service.refreshLiveInventoryMirror = refresh || (async (...args) => { calls.push(args); });
  h.service.inventory.correctSaleDetailSize = async (input) => ({
    inventory: 'row_swapped', ledger: 'updated', ledgerRecordId: 'ledger_1',
    liveRecordIds: ['live_43'], input,
  });
  return { ...h, calls };
};

const sizeCorrectionPayload = {
  submitKey: 'correction-key-size', salesEntryRecordId: 'sale_1',
  details: [{ recordId: 'detail_1', size: '42', actualAmount: '180' }],
  payments: [], gift: '', accessory: '', accessoryTotal: '0',
};

test('确认单：43→42 尺码更正后复用 liveInventory 补刷，并带库存流水/主表 followUp', async () => {
  const h = makeSize43Harness();
  const result = await h.service.correct(sizeCorrectionPayload, { actor: { openId: 'ou_a' }, requestId: 'req-size' });
  assert.equal(result.ok, true);
  assert.equal(h.calls.length, 1, '一次改单只调用一次补刷');
  assert.deepEqual(h.calls[0][1], [{ liveRecordIds: ['live_43'], productRecordId: 'prod_1' }]);
  assert.equal(h.calls[0][2].source, 'sales_correction');
  assert.equal(h.calls[0][2].taskId, result.audit.task_id);
  assert.deepEqual(h.calls[0][2].followUpRecords, [
    { tableKey: 'inventoryLedger', recordId: 'ledger_1' },
    { tableKey: 'salesEntry', recordId: 'sale_1' },
  ]);
  const sameTypeUpdate = h.writes.find((write) => write.key === 'salesDetail' && write.id === 'detail_1');
  assert.ok(sameTypeUpdate);
  assert.equal('fulfillmentStatus' in sameTypeUpdate.values, false, '同类型改码不写履约状态');
  assert.equal('deliveredAt' in sameTypeUpdate.values, false, '同类型改码不写交付日');
});

test('确认单：补刷抛错只 warn，已成功的尺码更正不能判失败', async () => {
  const h = makeSize43Harness(async () => { throw new Error('mirror refresh boom'); });
  await assert.doesNotReject(() => h.service.correct(sizeCorrectionPayload, { actor: { openId: 'ou_a' }, requestId: 'req-size-err' }));
  const stored = await h.service.store.get('sales_correction_' + require('node:crypto').createHash('sha256').update(sizeCorrectionPayload.submitKey).digest('hex').slice(0, 24));
  assert.equal(stored.status, 'completed');
});

const makeCrossTypeHarness = () => {
  const h = makeHarness();
  const DF = F.salesDetail.fields;
  h.rows.salesDetail[0].fields[DF.size] = [{ record_ids: ['size_37'] }];
  h.rows.salesDetail[0].fields[DF.fulfillmentStatus] = '未交付';
  h.rows.salesDetail[0].fields[DF.deliveredAt] = null;
  h.rows.behavior.push({ record_id: 'beh_pre', fields: { [F.behavior.fields.code]: 'SALE_PREPAID' } });
  h.rows.salesDetail[0].fields[DF.tradeType] = [{ record_ids: ['beh_pre'] }];
  h.service.inventory.sizeReferences.resolveLinkedCell = async (cell) => {
    const id = (cell || [])[0]?.record_ids?.[0] || '';
    return { size: Number(id.replace('size_', '')), recordId: id };
  };
  h.service.scanPageService = { lookup: async () => ({
    number: '6266-55|黑色|女', rows: [{ size_text: '37', total: 0 }, { size_text: '39', total: 1 }],
    columns: [], sizes_degraded: false,
  }) };
  const tradeCodes = [];
  h.service.references.resolveSalesTradeType = async (code) => { tradeCodes.push(code); return { recordId: 'trade_' + code }; };
  h.service.refreshLiveInventoryMirror = async () => {};
  h.service.inventory.correctSaleDetailSize = async (input) => ({
    inventory: 'row_swapped', ledger: 'created', ledgerRecordId: 'ledger_1', liveRecordIds: ['live_39'], input,
  });
  return { ...h, tradeCodes };
};

test('确认单：预定37→现货39时同步履约状态为已交付并写本次交付日', async () => {
  const h = makeCrossTypeHarness();
  const result = await h.service.correct({
    submitKey: 'correction-key-cross-to-cash', salesEntryRecordId: 'sale_1',
    details: [{ recordId: 'detail_1', size: '39', actualAmount: '180' }],
    payments: [], gift: '', accessory: '', accessoryTotal: '0',
  }, { actor: { openId: 'ou_a' }, requestId: 'req-cross-cash' });
  assert.equal(result.ok, true);
  assert.deepEqual(h.tradeCodes, ['SALE_CASH']);
  const update = h.writes.find((write) => write.key === 'salesDetail' && write.id === 'detail_1');
  assert.ok(update);
  assert.equal(update.values.fulfillmentStatus, '已交付');
  assert.equal(update.values.deliveredAt, NOW);
  assert.equal(h.rows.salesDetail[0].fields[F.salesDetail.fields.fulfillmentStatus], '已交付');
  assert.equal(h.rows.salesDetail[0].fields[F.salesDetail.fields.deliveredAt], NOW);
  const sizeAudit = result.audit.details.find((item) => item.kind === 'size');
  assert.equal(sizeAudit.from_fulfillment_status, '未交付');
  assert.equal(sizeAudit.to_fulfillment_status, '已交付');
  assert.equal(sizeAudit.from_delivered_at, null);
  assert.equal(sizeAudit.to_delivered_at, NOW);
});

test('确认单：现货39→预定37时履约状态改未交付并清空交付日', async () => {
  const h = makeCrossTypeHarness();
  const DF = F.salesDetail.fields;
  h.rows.salesDetail[0].fields[DF.size] = [{ record_ids: ['size_39'] }];
  h.rows.salesDetail[0].fields[DF.fulfillmentStatus] = '已交付';
  h.rows.salesDetail[0].fields[DF.deliveredAt] = 1234;
  h.rows.behavior.push({ record_id: 'beh_cash', fields: { [F.behavior.fields.code]: 'SALE_CASH' } });
  h.rows.salesDetail[0].fields[DF.tradeType] = [{ record_ids: ['beh_cash'] }];
  const result = await h.service.correct({
    submitKey: 'correction-key-cross-to-prepaid', salesEntryRecordId: 'sale_1',
    details: [{ recordId: 'detail_1', size: '37', actualAmount: '180' }],
    payments: [], gift: '', accessory: '', accessoryTotal: '0',
  }, { actor: { openId: 'ou_a' }, requestId: 'req-cross-prepaid' });
  assert.equal(result.ok, true);
  assert.deepEqual(h.tradeCodes, ['SALE_PREPAID']);
  const update = h.writes.find((write) => write.key === 'salesDetail' && write.id === 'detail_1');
  assert.ok(update);
  assert.equal(update.values.fulfillmentStatus, '未交付');
  assert.equal(update.values.deliveredAt, null);
  const sizeAudit = result.audit.details.find((item) => item.kind === 'size');
  assert.equal(sizeAudit.from_fulfillment_status, '已交付');
  assert.equal(sizeAudit.to_fulfillment_status, '未交付');
  assert.equal(sizeAudit.from_delivered_at, 1234);
  assert.equal(sizeAudit.to_delivered_at, null);
});
