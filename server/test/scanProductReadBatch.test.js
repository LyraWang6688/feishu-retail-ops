'use strict';

/**
 * 2026-12-07（线上事故：扫码页「暂时打不开，请稍后再试」）：
 * 同一条货、同一时刻实测——单条读 6.1/14.2/6.5 秒，批量读（只传 1 条）1.28/1.39/1.57 秒。
 * 这里钉住：① 优先走批量口；② 批量为空时**必须**再用单条读确认（新品刚建档不能被报成"没找到"）；
 * ③ 批量口抛瞬时错误时，行为与改前一致（上抛，由上层给人话）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { SCAN_PAGE } = require('../src/config/scanPage');
const { createScanPageService } = require('../src/services/scanPageService');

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

const makeGateway = ({ batchRows = [PRODUCT], batchError = null, getError = null } = {}) => {
  const calls = [];
  const gateway = {
    calls,
    schema: { appToken: 'scan_product_batch_test' },
    table: (key) => V1_BITABLE_SCHEMA.tables[key],
    getBatch: async (tableKey, ids) => {
      calls.push({ kind: 'getBatch', tableKey, ids });
      if (batchError) throw batchError;
      return batchRows;
    },
    get: async (tableKey, recordId) => {
      calls.push({ kind: 'get', tableKey, recordId });
      if (getError) throw getError;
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
    listByFilter: async (tableKey) => {
      calls.push({ kind: 'listByFilter', tableKey });
      return [];
    },
  };
  return gateway;
};

const scanOf = (gateway) => createScanPageService(gateway, {
  config: { ...SCAN_PAGE, cache: { ...SCAN_PAGE.cache, enabled: false } },
  snapshot: false,
  productCache: false,
});

test('recordId 取货品：优先走批量口，不再发单条读', async () => {
  const gateway = makeGateway();
  const timing = {};
  const view = await scanOf(gateway).lookup({ recordId: 'prod_1', requestId: 'r_batch', timing });
  assert.equal(view.found, true);
  assert.equal(view.price_text.includes('399'), true);
  assert.equal(gateway.calls.filter((c) => c.kind === 'getBatch').length, 1);
  assert.equal(gateway.calls.filter((c) => c.kind === 'get').length, 0, '命中批量后不许再单条读');
  assert.equal(timing.product_source, 'record_batch');
});

test('批量口没拿到（新品索引还没跟上）⇒ 退回单条读确认，仍然扫得到', async () => {
  const gateway = makeGateway({ batchRows: [] });
  const timing = {};
  const view = await scanOf(gateway).lookup({ recordId: 'prod_1', requestId: 'r_batch_miss', timing });
  assert.equal(view.found, true, '批量为空不能直接判"没找到"');
  assert.equal(gateway.calls.filter((c) => c.kind === 'getBatch').length, 1);
  assert.equal(gateway.calls.filter((c) => c.kind === 'get').length, 1, '必须用单条读拿权威答案');
  assert.equal(timing.product_source, 'record_get');
});

test('批量口没拿到 + 单条读 404 ⇒ 回 not found，且不整表读 product', async () => {
  const gateway = makeGateway({ batchRows: [] });
  const view = await scanOf(gateway).lookup({ recordId: 'prod_missing', requestId: 'r_missing' });
  assert.equal(view.found, false);
  assert.equal(gateway.calls.filter((c) => c.kind === 'listAll' && c.tableKey === 'product').length, 0);
});

test('批量口抛瞬时错误 ⇒ 按既有口径上抛（不在这里吞成"没找到"）', async () => {
  const error = new Error('TooManyRequest');
  error.code = '1254290';
  const gateway = makeGateway({ batchError: error });
  await assert.rejects(() => scanOf(gateway).lookup({ recordId: 'prod_1', requestId: 'r_transient' }), /TooManyRequest/);
});

test('只有单条 get 的老网关：行为不变（仍然单条读）', async () => {
  const gateway = makeGateway();
  delete gateway.getBatch;
  const timing = {};
  const view = await scanOf(gateway).lookup({ recordId: 'prod_1', requestId: 'r_old', timing });
  assert.equal(view.found, true);
  assert.equal(gateway.calls.filter((c) => c.kind === 'get').length, 1);
  assert.equal(timing.product_source, 'record_get');
});
