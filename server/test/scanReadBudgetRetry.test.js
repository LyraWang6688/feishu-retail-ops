'use strict';

/**
 * 2026-12-07（业务负责人批准）：
 *   ① 扫码页读预算 8 秒 → 20 秒（飞书单文档重算期间一条记录读 6~25 秒是常态）；
 *   ② 对飞书 1254607（Data not ready）做**快速重试 2 次**（共 3 次尝试）；
 *   ③ 「销售汇总」日期列已从「销售日」改名为「每日」—— 代码跟着表走，
 *      否则「今日现金」永远找不到今天的记录（页面三个 0 + 「今天还没有填写期初现金」）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { SCAN_PAGE } = require('../src/config/scanPage');
const { SCAN_READ_RETRY } = require('../src/config/scanReadRetry');
const { createScanPageService } = require('../src/services/scanPageService');
const { readWithRetry } = require('../src/services/gatewayReadRetry');

const PRODUCT = {
  record_id: 'prod_1',
  fields: { 编号: 'YD6693-2|黑色|男', 货号: 'YD6693-2', 颜色: '黑色', 类别: '男', 单价: 399 },
};

const larkError = (code, message) => Object.assign(new Error(message || 'Request failed with status code 400'), { code });

const makeGateway = (calls) => ({
  schema: { appToken: 'scan_read_retry_test' },
  table: (key) => V1_BITABLE_SCHEMA.tables[key],
  getBatch: async (tableKey, ids, options) => {
    calls.push({ kind: 'getBatch', tableKey, ids, options });
    return [PRODUCT];
  },
  get: async (tableKey, recordId, options) => {
    calls.push({ kind: 'get', tableKey, recordId, options });
    return PRODUCT;
  },
  listAll: async () => [],
  listByFilter: async (tableKey, filter, options) => {
    calls.push({ kind: 'listByFilter', tableKey, options });
    return [];
  },
});

test('读预算默认 20 秒；扫码读的瞬时重试次数默认 2 次', () => {
  assert.equal(SCAN_PAGE.reads.budgetMs, 20000);
  assert.equal(SCAN_READ_RETRY.maxRetries, 2);
  assert.equal(SCAN_READ_RETRY.baseDelayMs, 300);
});

test('1254607 是瞬时错误：按 override 重试 2 次（共 3 次尝试）后成功', async () => {
  let calls = 0;
  const out = await readWithRetry('test:retry_1254607', async () => {
    calls += 1;
    if (calls < 3) throw larkError('1254607', 'Data not ready, please try again later');
    return 'ok';
  }, { retry: { maxRetries: 2, baseDelayMs: 0 } });
  assert.equal(out, 'ok');
  assert.equal(calls, 3);
});

test('确定性错误（记录不存在 1254043）一次都不重试', async () => {
  let calls = 0;
  await assert.rejects(
    () => readWithRetry('test:retry_404', async () => {
      calls += 1;
      throw larkError('1254043', 'RecordIdNotFound');
    }, { retry: { maxRetries: 2, baseDelayMs: 0 } }),
    /RecordIdNotFound/,
  );
  assert.equal(calls, 1);
});

test('扫码页把 reads.retry 透传给网关（批量口）', async () => {
  const calls = [];
  const scan = createScanPageService(makeGateway(calls), {
    config: { ...SCAN_PAGE, cache: { ...SCAN_PAGE.cache, enabled: false } },
    snapshot: false,
    productCache: false,
  });
  const view = await scan.lookup({ recordId: 'prod_1', requestId: 'r_retry_passthrough' });
  assert.equal(view.found, true);
  const batch = calls.find((c) => c.kind === 'getBatch');
  assert.ok(batch, '应走批量口');
  assert.equal(batch.options.retry.maxRetries, 2);
  assert.equal(batch.options.retry.baseDelayMs, 300);
});

test('「销售汇总」日期列名跟着表走：每日（不是销售日）', () => {
  const saleDate = V1_BITABLE_SCHEMA.tables.salesSummary.readOnlyFields.saleDate;
  assert.equal(saleDate.name, '每日');
});
