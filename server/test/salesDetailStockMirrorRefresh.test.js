'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const {
  expectedStockByProductSize, followUpRecordsForProducts, settleSalesDetailStockMirror,
} = require('../src/services/mirror/salesDetailStockRefresh');
const { refreshLiveInventoryMirror, refreshFollowUpRecords } = require('../src/services/mirror/liveInventoryRefresh');
const {
  createSalesDetailStockPendingStore, recordPendingSalesDetailStockRefresh,
  runPendingSalesDetailStockRefreshOnce,
} = require('../src/services/mirror/salesDetailStockPending');

const SF = V1_BITABLE_SCHEMA.tables.salesDetail.fields;
const LF = V1_BITABLE_SCHEMA.tables.liveInventory.fields;

const withProduction = async (run) => {
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try { return await run(); } finally {
    if (prev === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prev;
  }
};

const link = (id) => [{ record_ids: [id], text: id }];
const salesRow = (id, { product = 'p1', size = 37, stock = 0, status = '未交付' } = {}) => ({
  record_id: id,
  fields: {
    [SF.product]: link(product),
    [SF.size]: [{ text: String(size) }],
    [SF.fulfillmentStatus]: status,
    [SF.stockQuantity]: stock,
  },
});
const liveRow = (id, { product = 'p1', size = 37 } = {}) => ({
  record_id: id,
  fields: {
    [LF.product]: link(product),
    [LF.size]: [{ text: String(size) }],
  },
});
const fakeMirror = ({ live = [], sales = [] } = {}) => {
  const rows = { liveInventory: live, salesDetail: sales };
  return {
    rows,
    listAll: (table) => rows[table] || [],
    get: (table, id) => (rows[table] || []).find((row) => row.record_id === id) || null,
  };
};
const tempStore = () => createSalesDetailStockPendingStore({
  dir: fs.mkdtempSync(path.join(os.tmpdir(), 'sales-detail-stock-')),
});

test('AC-SDS1 期望库存 = 实时库存按货品+尺码计数；followUp 只挑受影响货品的销售明细', () => {
  const expected = expectedStockByProductSize([
    liveRow('l1', { product: 'p1', size: 37 }),
    liveRow('l2', { product: 'p1', size: 37 }),
    liveRow('l3', { product: 'p1', size: 38 }),
    liveRow('l4', { product: 'p2', size: 37 }),
  ]);
  assert.equal(expected.get('p1|37'), 2);
  assert.equal(expected.get('p1|38'), 1);
  assert.equal(expected.get('p2|37'), 1);
  const mirror = fakeMirror({
    sales: [salesRow('sd1', { product: 'p1' }), salesRow('sd2', { product: 'p2' }), salesRow('sd3', { product: 'p3' })],
  });
  assert.deepEqual(followUpRecordsForProducts({ mirror, productIds: ['p1', 'p3'] }), [
    { tableKey: 'salesDetail', recordId: 'sd1' },
    { tableKey: 'salesDetail', recordId: 'sd3' },
  ]);
});

test('AC-SDS2 回读销售明细并等「库存数量」跟上：先 0 后 2，重试后稳定', async () => {
  const mirror = fakeMirror({
    live: [liveRow('l1', { size: 37 }), liveRow('l2', { size: 37 })],
    sales: [salesRow('sd1', { size: 37, stock: 0 })],
  });
  let calls = 0;
  const sleepCalls = [];
  const outcome = await withProduction(() => settleSalesDetailStockMirror({
    gateway: {},
    recordIds: ['sd1'],
    deps: {
      getMirror: () => mirror,
      mirrorRefreshRecord: async () => {
        calls += 1;
        if (calls >= 2) mirror.rows.salesDetail[0].fields[SF.stockQuantity] = 2;
        return true;
      },
      formulaSync: { maxAttempts: 4, delayMs: 5 },
      sleep: async (ms) => { sleepCalls.push(ms); },
    },
  }));
  assert.deepEqual(outcome, { doneIds: ['sd1'], pendingIds: [] });
  assert.equal(calls, 2);
  assert.deepEqual(sleepCalls, [5]);
});

test('AC-SDS3 仍没跟上 ⇒ followUp 写入销售明细 pending', async () => {
  const mirror = fakeMirror({
    live: [liveRow('l1', { size: 37 }), liveRow('l2', { size: 37 })],
    sales: [salesRow('sd1', { size: 37, stock: 0 })],
  });
  const pending = [];
  await withProduction(() => refreshFollowUpRecords({}, [{ tableKey: 'salesDetail', recordId: 'sd1' }], {
    getMirror: () => mirror,
    mirrorRefreshRecord: async () => true,
    formulaSync: { maxAttempts: 2, delayMs: 0 },
    sleep: async () => {},
    recordPendingSalesDetailStockRefresh: async (ids, ctx) => { pending.push({ ids, ctx }); },
    source: 'purchase_acceptance', taskId: 't1', batchNo: 'b1',
  }));
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0].ids, ['sd1']);
  assert.equal(pending[0].ctx.source, 'purchase_acceptance');
  assert.equal(pending[0].ctx.taskId, 't1');
});

test('AC-SDS4 实时库存公式补齐后（无 pending）立即回读受影响销售明细', async () => {
  const mirror = fakeMirror({
    live: [liveRow('l1')],
    sales: [salesRow('sd1', { stock: 1 })],
  });
  mirror.get = (table, id) => {
    if (table === 'liveInventory' && id === 'l1') {
      return { fields: {
        [LF.stockKey]: [{ text: '3783|黑色|女|37' }],
        [LF.recordId]: [{ text: 'p1' }],
      } };
    }
    if (table === 'salesDetail') return mirror.rows.salesDetail.find((row) => row.record_id === id) || null;
    return null;
  };
  const calls = [];
  const outcome = await withProduction(() => refreshLiveInventoryMirror({}, [
    { liveRecordIds: ['l1'], productRecordId: 'p1' },
  ], {
    getMirror: () => mirror,
    mirrorRefreshRecord: async (_gateway, tableKey, id) => { calls.push(tableKey + ':' + id); return true; },
    formulaSync: { maxAttempts: 1, delayMs: 0 },
  }));
  assert.deepEqual(outcome.pendingIds, []);
  assert.deepEqual(calls, ['liveInventory:l1', 'salesDetail:sd1']);
});

test('AC-SDS5 实时库存仍在 pending ⇒ 销售明细跟随 followUpRecords 一起入队', async () => {
  const mirror = fakeMirror({ live: [], sales: [salesRow('sd1')] });
  mirror.get = () => ({ fields: {} });
  const recorded = [];
  await withProduction(() => refreshLiveInventoryMirror({}, [
    { liveRecordIds: ['l2'], productRecordId: 'p1' },
  ], {
    getMirror: () => mirror,
    mirrorRefreshRecord: async () => true,
    recordPendingLiveInventoryMirrorRefresh: async (ids, ctx) => { recorded.push({ ids, ctx }); },
  }));
  assert.equal(recorded.length, 1);
  assert.deepEqual(recorded[0].ctx.followUpRecords, [{ tableKey: 'salesDetail', recordId: 'sd1' }]);
});

test('AC-SDS6 销售明细 pending：没跟上续期重试，跟上后删除', async () => {
  const store = tempStore();
  await recordPendingSalesDetailStockRefresh(['sd1'], { source: 'test', now: 1000, store });
  const row = (await store.list())[0];
  assert.equal(row.sales_detail_record_id, 'sd1');
  assert.equal(row.source, 'test');
  const mirror = fakeMirror({
    live: [liveRow('l1'), liveRow('l2')],
    sales: [salesRow('sd1', { stock: 0 })],
  });
  const deps = {
    getMirror: () => mirror,
    mirrorRefreshRecord: async () => true,
    sleep: async () => {},
  };
  const first = await withProduction(() => runPendingSalesDetailStockRefreshOnce({
    gateway: {}, store, now: row.next_attempt_at, deps,
  }));
  assert.equal(first.stillPending, 1);
  const afterFail = (await store.list())[0];
  assert.equal(afterFail.attempts, 1);
  mirror.rows.salesDetail[0].fields[SF.stockQuantity] = 2;
  const second = await withProduction(() => runPendingSalesDetailStockRefreshOnce({
    gateway: {}, store, now: afterFail.next_attempt_at, deps,
  }));
  assert.equal(second.completed, 1);
  assert.equal((await store.list()).length, 0);
});

test('AC-SDS7 启动时挂销售明细 pending 后台补刷；验收不再做一次性整表回读兜底', () => {
  const app = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8');
  assert.match(app, /startSalesDetailStockRefreshRuntime\(\)/);
  const batch = fs.readFileSync(path.join(__dirname, '../src/services/purchaseOrderBatchService.js'), 'utf8');
  assert.equal(batch.includes('refreshSalesDetailStockMirror'), false);
});
