'use strict';

/**
 * 「赠品管理」逐件落库（2026-12-09）的判据。
 *
 * 覆盖五件事：
 *   ① 资金页 gifts_json 的解析（坏数据不炸、同配品合并、上限生效）；
 *   ② worker 只在**销售写成功**后写赠品，且写的是「赠品 / 数量 / 关联销售」三列；
 *   ③ 幂等：本单已有赠品行 ⇒ 整单跳过（**按销售单号查赠品表**，不是读反向字段）；
 *   ④ 赠品写失败 ⇒ **销售结果不受影响**（只记 warn）；
 *   ⑤ 没有单号 ⇒ **不写**（查不了重就不冒重复写的险）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseGiftsJson } = require('../src/services/scanWrite/saleAsyncSubmit');
const { createGiftRecordService } = require('../src/services/giftRecordService');
const { createSalesAsyncWorker } = require('../src/services/salesAsyncWorker');
const { createSalesJobStore, STATUS } = require('../src/services/salesJobStore');
const { SCAN_WRITE } = require('../src/config/scanWrite');

const waitFor = async (fn, { timeoutMs = 2000, intervalMs = 10 } = {}) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error('waitFor timeout');
};

test('gifts_json：正常数组 → [{recordId, quantity}]', () => {
  const rows = parseGiftsJson(JSON.stringify([
    { recordId: 'recA', quantity: 2 },
    { recordId: 'recB', quantity: 1 },
  ]));
  assert.deepEqual(rows, [{ recordId: 'recA', quantity: 2 }, { recordId: 'recB', quantity: 1 }]);
});

test('gifts_json：坏 JSON / 不是数组 ⇒ 空数组（销售照常，只是不写赠品管理）', () => {
  assert.deepEqual(parseGiftsJson('not-json'), []);
  assert.deepEqual(parseGiftsJson('{"a":1}'), []);
  assert.deepEqual(parseGiftsJson(''), []);
  assert.deepEqual(parseGiftsJson(null), []);
});

test('gifts_json：同一配品多行合并数量；0/负数/非数字丢掉；name: 前缀不猜 id', () => {
  const rows = parseGiftsJson(JSON.stringify([
    { recordId: 'recA', quantity: 1 },
    { recordId: 'recA', quantity: 2 },
    { recordId: 'recB', quantity: 0 },
    { recordId: 'recC', quantity: -1 },
    { recordId: 'name:旧赠品', quantity: 1 },
    { recordId: '', quantity: 1 },
  ]));
  assert.deepEqual(rows, [{ recordId: 'recA', quantity: 3 }]);
});

test('gifts_json：行数与单行数量都夹到配置上限', () => {
  const many = Array.from({ length: SCAN_WRITE.sale.giftRowsMax + 5 }, (_, i) => ({ recordId: 'rec' + i, quantity: 1 }));
  assert.equal(parseGiftsJson(JSON.stringify(many)).length, SCAN_WRITE.sale.giftRowsMax);
  const big = [{ recordId: 'recA', quantity: SCAN_WRITE.sale.giftQuantityMax + 50 }];
  assert.equal(parseGiftsJson(JSON.stringify(big))[0].quantity, SCAN_WRITE.sale.giftQuantityMax);
});

// ── service ─────────────────────────────────────────────────────────────────
const giftGateway = ({ existing = [], tableId = 'tblGift', failBatch = false, calls } = {}) => ({
  table: (key) => (key === 'giftRecord'
    ? { tableName: '赠品管理', tableId, fields: { gift: '赠品', quantity: '数量', salesEntry: '关联销售' } }
    : { fields: { orderNo: '销售单号' } }),
  listByFilter: async (tableKey, filter) => {
    if (calls) calls.filter = filter;
    return existing.map((id) => ({ record_id: id }));
  },
  createBatch: async (tableKey, rows) => {
    if (calls) calls.giftRows = rows;
    if (failBatch) throw new Error('gift batch boom');
    return rows.map((_, index) => ({ recordId: 'gift_' + index }));
  },
});

test('service：写三列 —— 赠品=配品 recordId、数量、关联销售=本单', async () => {
  const calls = {};
  const service = createGiftRecordService({ gateway: giftGateway({ calls }) });
  const out = await service.syncForSale({
    salesEntryRecordId: 'main_1',
    orderNo: 'XSD-20261209-0001',
    gifts: [{ recordId: 'recA', quantity: 2 }, { recordId: 'recB', quantity: 1 }],
  });
  assert.equal(out.ok, true);
  assert.equal(out.written, 2);
  assert.deepEqual(calls.giftRows, [
    { gift: ['recA'], quantity: 2, salesEntry: ['main_1'] },
    { gift: ['recB'], quantity: 1, salesEntry: ['main_1'] },
  ]);
  assert.match(calls.filter, /XSD-20261209-0001/, '查重必须按销售单号（反向字段读不到）');
  assert.match(calls.filter, /关联销售/, '查的是赠品表的「关联销售」列');
});

test('service：本单已有赠品行 ⇒ 整单跳过（幂等，不重复建行）', async () => {
  const calls = {};
  const service = createGiftRecordService({ gateway: giftGateway({ existing: ['gift_old'], calls }) });
  const out = await service.syncForSale({
    salesEntryRecordId: 'main_1', orderNo: 'XSD-20261209-0001', gifts: [{ recordId: 'recA', quantity: 1 }],
  });
  assert.equal(out.written, 0);
  assert.equal(out.reason, 'already_written');
  assert.equal(calls.giftRows, undefined);
});

test('service：没有单号 ⇒ 不写（查不了重就不冒重复写的险）', async () => {
  const calls = {};
  const service = createGiftRecordService({ gateway: giftGateway({ calls }) });
  const out = await service.syncForSale({ salesEntryRecordId: 'main_1', gifts: [{ recordId: 'recA', quantity: 1 }] });
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'order_no_missing');
  assert.equal(calls.giftRows, undefined);
});

test('service：没配 tableId ⇒ 不写、返回 table_not_configured（不抛）', async () => {
  const service = createGiftRecordService({ gateway: giftGateway({ tableId: '' }) });
  const out = await service.syncForSale({
    salesEntryRecordId: 'main_1', orderNo: 'XSD-20261209-0001', gifts: [{ recordId: 'recA', quantity: 1 }],
  });
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'table_not_configured');
});

// ── worker 接线 ─────────────────────────────────────────────────────────────
const makeWorker = ({ existing = [], failGift = false, stock = { failed: 0 } } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sale-gift-'));
  const calls = { giftRows: null, warns: [], filter: '' };
  const gateway = {
    ...giftGateway({ existing, failBatch: failGift, calls }),
    listByFilter: async (tableKey, filter) => {
      if (tableKey === 'giftRecord') { calls.filter = filter; return existing.map((id) => ({ record_id: id })); }
      return [];
    },
    create: async () => ({ recordId: 'main_1' }),
  };
  const sessions = {
    addLine: async () => ({ ok: true, session: { sale: { lines: [] } } }),
    saveSaleProgress: async () => undefined,
  };
  const writeService = {
    sessions,
    submitSale: async () => ({ ok: true, order_no: 'XSD-20261209-0001', sales_entry_record_id: 'main_1', stock }),
  };
  const jobStore = createSalesJobStore({ dir });
  const worker = createSalesAsyncWorker({
    gateway,
    writeService,
    jobStore,
    logger: {
      logInfo() {},
      logWarn(event, payload) { calls.warns.push({ event, payload }); },
      logError() {},
    },
  });
  return { worker, calls, dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
};

const salePayload = (over = {}) => ({
  open_id: 'ou_1',
  order_no: 'XSD-20261209-0001',
  gift: '袜子×1',
  lines: [{ product_record_id: 'p1', size: 41, trade_type: 'SALE_CASH', actual_amount: 99, number: 'p', item_no: 'p', color: '黑' }],
  payments: [{ method: '微信扫码', amount: 99 }],
  gifts: [{ recordId: 'recA', quantity: 1 }],
  ...over,
});

test('worker：销售写成功后逐件写赠品管理；没有 gifts 的旧 job 一个请求都不发', async () => {
  const h = makeWorker();
  try {
    const queued = await h.worker.enqueue({ submitKey: 'scan_sale:s:1', payload: salePayload() });
    const done = await h.worker.process(queued.job.job_id);
    assert.equal(done.status, STATUS.succeeded);
    await waitFor(() => h.calls.giftRows);
    assert.deepEqual(h.calls.giftRows, [{ gift: ['recA'], quantity: 1, salesEntry: ['main_1'] }]);
    assert.match(h.calls.filter, /XSD-20261209-0001/, '查重用的是本单销售单号');

    const legacy = await h.worker.enqueue({ submitKey: 'scan_sale:s:2', payload: salePayload({ gifts: undefined }) });
    const legacyDone = await h.worker.process(legacy.job.job_id);
    assert.equal(legacyDone.status, STATUS.succeeded);
    assert.equal(h.calls.giftRows.length, 1, '没有结构化赠品 ⇒ 不写赠品管理');
  } finally { h.cleanup(); }
});

test('worker：本单已有赠品行 ⇒ 不重复写', async () => {
  const h = makeWorker({ existing: ['gift_old'] });
  try {
    const queued = await h.worker.enqueue({ submitKey: 'scan_sale:s:1', payload: salePayload() });
    const done = await h.worker.process(queued.job.job_id);
    assert.equal(done.status, STATUS.succeeded);
    assert.equal(h.calls.giftRows, null);
  } finally { h.cleanup(); }
});

test('worker：赠品写库抛错 ⇒ 销售仍然 succeeded，只记一条 warn', async () => {
  const h = makeWorker({ failGift: true });
  try {
    const queued = await h.worker.enqueue({ submitKey: 'scan_sale:s:1', payload: salePayload() });
    const done = await h.worker.process(queued.job.job_id);
    assert.equal(done.status, STATUS.succeeded);
    assert.ok(h.calls.warns.some((item) => item.event === 'sales.gift_record.write_failed'));
  } finally { h.cleanup(); }
});
