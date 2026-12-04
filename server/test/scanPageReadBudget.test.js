'use strict';

/**
 * 2026-12-04：扫码页读预算 / 快照在途等待。
 * 钉住：1254290 这类瞬时错误不再回退整表；快照重拉窗口最多等 2 秒。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { SCAN_PAGE } = require('../src/config/scanPage');
const { createScanPageService } = require('../src/services/scanPageService');

const NUMBER = 'YD6693-2|黑色|男';
const PRODUCT = {
  record_id: 'prod_1',
  fields: { 编号: NUMBER, 货号: 'YD6693-2', 颜色: '黑色', 类别: '男', 单价: 399 },
};
const INVENTORY = [{
  record_id: 'inv_40',
  fields: {
    编号: [{ record_ids: ['prod_1'] }],
    尺码: [{ record_ids: ['size_40'] }],
    所属状态: '门盒',
    库存键: NUMBER + '|40',
    品类: '休闲鞋',
    更新时间: Date.UTC(2026, 11, 4, 8, 0),
  },
}];

const configWith = (patch = {}) => ({
  ...SCAN_PAGE,
  cache: { ...SCAN_PAGE.cache, enabled: false },
  reads: { ...SCAN_PAGE.reads, budgetMs: 8000, ...(patch.reads || {}) },
  snapshot: { ...SCAN_PAGE.snapshot, waitMs: 2000, ...(patch.snapshot || {}) },
});

const gatewayOf = ({ filterError = null } = {}) => {
  const calls = [];
  return {
    calls,
    table: (key) => V1_BITABLE_SCHEMA.tables[key],
    listAll: async (key) => {
      calls.push({ kind: 'listAll', tableKey: key });
      return key === 'product' ? [PRODUCT] : [];
    },
    listByFilter: async (key) => {
      calls.push({ kind: 'listByFilter', tableKey: key });
      if (filterError) throw filterError;
      return key === 'liveInventory' ? INVENTORY : [];
    },
  };
};

test('1254290 瞬时错误：不回退整表，快速失败', async () => {
  const error = new Error('TooManyRequest');
  error.code = '1254290';
  const gateway = gatewayOf({ filterError: error });
  const scan = createScanPageService(gateway, { config: configWith(), snapshot: false });
  await assert.rejects(() => scan.lookup({ number: NUMBER, requestId: 'r_limit' }), /TooManyRequest/);
  assert.equal(
    gateway.calls.filter((c) => c.kind === 'listAll' && c.tableKey === 'liveInventory').length,
    0,
    '瞬时错误不许回退整表',
  );
});

test('确定性筛选错误（InvalidFilter）：仍回退整表，结果不变', async () => {
  const error = new Error('InvalidFilter');
  error.code = '1254018';
  const gateway = gatewayOf({ filterError: error });
  const scan = createScanPageService(gateway, { config: configWith(), snapshot: false });
  const view = await scan.lookup({ number: NUMBER, requestId: 'r_invalid_filter' });
  assert.equal(view.found, true);
  assert.ok(
    gateway.calls.some((c) => c.kind === 'listAll' && c.tableKey === 'liveInventory'),
    '公式不可用时应回退整表',
  );
});

test('快照刷新在途：最多等 waitMs，等到就用快照（不再发过滤读）', async () => {
  const gateway = gatewayOf();
  let waited = 0;
  const snapshot = {
    get: () => ({ ready: false, reason: 'not_ready', records: null, ageMs: null }),
    waitReady: async ({ timeoutMs }) => {
      waited = timeoutMs;
      return { ready: true, reason: '', records: INVENTORY, ageMs: 0 };
    },
  };
  const scan = createScanPageService(gateway, { config: configWith(), snapshot });
  const view = await scan.lookup({ number: NUMBER, requestId: 'r_wait' });
  assert.equal(view.found, true);
  assert.equal(view.total, 1);
  assert.equal(waited, 2000);
  assert.equal(
    gateway.calls.filter((c) => c.kind === 'listByFilter' && c.tableKey === 'liveInventory').length,
    0,
    '等到快照后不许再发一次过滤读',
  );
});
