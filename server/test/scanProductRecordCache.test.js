'use strict';

/**
 * 2026-12-04：扫码页按 record_id 取货品 —— 不再整表读 product。
 * 线上日志：整表读 728 条 15.6~40.7 秒；这里钉住“单条读 + 单条缓存 + 货品变更失效”。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { SCAN_PAGE } = require('../src/config/scanPage');
const { createScanPageService } = require('../src/services/scanPageService');
const { createScanProductRecordCache, invalidateScanProductRecordCache } = require('../src/services/scanProductRecordCache');
const { warmProductSearchSnapshot, resetProductSearchSnapshot } = require('../src/services/productSearchSnapshot');

const PRODUCT = {
  record_id: 'prod_1',
  fields: {
    编号: 'YD6693-2|黑色|男',
    货号: 'YD6693-2',
    颜色: '黑色',
    类别: '男',
    单价: 399,
  },
};

const makeGateway = () => {
  const calls = [];
  const gateway = {
    calls,
    schema: { appToken: 'scan_product_cache_test' },
    table: (key) => V1_BITABLE_SCHEMA.tables[key],
    get: async (tableKey, recordId) => {
      calls.push({ kind: 'get', tableKey, recordId });
      if (tableKey === 'product' && recordId === 'prod_1') return PRODUCT;
      const error = new Error('RecordIdNotFound');
      error.code = 1254043;
      throw error;
    },
    listAll: async (tableKey) => {
      calls.push({ kind: 'listAll', tableKey });
      if (tableKey === 'product') throw new Error('扫码页不许整表读 product');
      return [];
    },
    listByFilter: async (tableKey, filter, options = {}) => {
      calls.push({ kind: 'listByFilter', tableKey, filter, options });
      return [];
    },
  };
  return gateway;
};

test('recordId 单条读：首次 get，第二次命中单条缓存，不整表读 product', async () => {
  let clock = 1_000;
  const cache = createScanProductRecordCache({ ttlMs: 600_000, maxEntries: 10, now: () => clock });
  const gateway = makeGateway();
  const scan = createScanPageService(gateway, { config: SCAN_PAGE, snapshot: false, productCache: cache });
  try {
    const first = await scan.lookup({ recordId: 'prod_1', requestId: 'r1' });
    assert.equal(first.found, true);
    assert.equal(gateway.calls.filter((c) => c.kind === 'get' && c.tableKey === 'product').length, 1);
    assert.equal(gateway.calls.filter((c) => c.kind === 'listAll' && c.tableKey === 'product').length, 0);

    const second = await scan.lookup({ recordId: 'prod_1', requestId: 'r2' });
    assert.equal(second.found, true);
    assert.equal(gateway.calls.filter((c) => c.kind === 'get' && c.tableKey === 'product').length, 1, '第二次应命中单条缓存');

    clock += 600_001;
    await scan.lookup({ recordId: 'prod_1', requestId: 'r3' });
    assert.equal(gateway.calls.filter((c) => c.kind === 'get' && c.tableKey === 'product').length, 2, 'TTL 过期后重读一条');
    assert.equal(gateway.calls.filter((c) => c.kind === 'listAll' && c.tableKey === 'product').length, 0);
  } finally { cache.dispose(); }
});

test('货品记录变更 ⇒ 单向失效；下一次扫码重新 get 一条', async () => {
  const cache = createScanProductRecordCache({ ttlMs: 600_000, maxEntries: 10, now: () => 1_000 });
  const gateway = makeGateway();
  const scan = createScanPageService(gateway, { config: SCAN_PAGE, snapshot: false, productCache: cache });
  try {
    await scan.lookup({ recordId: 'prod_1', requestId: 'r1' });
    assert.equal(gateway.calls.filter((c) => c.kind === 'get').length, 1);
    invalidateScanProductRecordCache('prod_1');
    await scan.lookup({ recordId: 'prod_1', requestId: 'r2' });
    assert.equal(gateway.calls.filter((c) => c.kind === 'get').length, 2);
  } finally { cache.dispose(); }
});
test('记录不存在（1254043）：直接回 not found，不为确认“没这条”去整表读 product', async () => {
  const cache = createScanProductRecordCache({ ttlMs: 600000, maxEntries: 10, now: () => 1000 });
  const gateway = makeGateway();
  const scan = createScanPageService(gateway, { config: SCAN_PAGE, snapshot: false, productCache: cache });
  try {
    const view = await scan.lookup({ recordId: 'missing', requestId: 'r_missing' });
    assert.equal(view.found, false);
    assert.equal(gateway.calls.filter((c) => c.kind === 'listAll' && c.tableKey === 'product').length, 0);
  } finally { cache.dispose(); }
});
test('预热货品快照命中：第一次扫新款不再 get，也不整表读', async () => {
  resetProductSearchSnapshot();
  const gateway = makeGateway();
  gateway.listAll = async (tableKey) => {
    gateway.calls.push({ kind: 'listAll', tableKey });
    return tableKey === 'product' ? [PRODUCT] : [];
  };
  try {
    await warmProductSearchSnapshot({ gateway });
    const productReads = () => gateway.calls.filter((c) => c.tableKey === 'product').length;
    const before = productReads();
    const scan = createScanPageService(gateway, { config: SCAN_PAGE, snapshot: false, productCache: false });
    const view = await scan.lookup({ recordId: 'prod_1', requestId: 'r_warm' });
    assert.equal(view.found, true);
    assert.equal(productReads(), before, '预热命中后扫码 0 次 product 读');
    assert.equal(gateway.calls.filter((c) => c.kind === 'get' && c.tableKey === 'product').length, 0);
  } finally {
    resetProductSearchSnapshot();
  }
});
