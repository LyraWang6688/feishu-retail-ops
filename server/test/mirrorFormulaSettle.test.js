'use strict';
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createMirrorStore } = require('../src/services/mirror/mirrorStore');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const {
  productFormulaSettled, liveInventoryFormulaSettled, settleProductRead,
} = require('../src/services/mirror/formulaSettle');
const { refreshLiveInventoryForProducts } = require('../src/services/mirror/productLiveInventoryRefresh');
const { createMirrorSync } = require('../src/services/mirror/sync');

const P = V1_BITABLE_SCHEMA.tables.product.fields;
const L = V1_BITABLE_SCHEMA.tables.liveInventory.fields;
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-formula-'));
const productOf = (number) => ({
  record_id: 'p1',
  fields: {
    [P.itemNo]: '1138-19', [P.color]: '黑色', [P.category]: '女', [P.number]: number,
  },
});

test('AC-MFS1 货品公式判据：编号=货号|颜色|类别；字段缺失时不判断', () => {
  assert.equal(productFormulaSettled(productOf('1138-19|黑色|女')), true);
  assert.equal(productFormulaSettled(productOf('1138-39|黑色|女')), false);
  assert.equal(productFormulaSettled({ record_id: 'p2', fields: {} }), true);
  assert.equal(liveInventoryFormulaSettled({
    fields: { [L.stockKey]: '1138-19|黑色|女|38', [L.size]: 38 },
  }, '1138-19|黑色|女'), true);
  assert.equal(liveInventoryFormulaSettled({
    fields: { [L.stockKey]: '1138-39|黑色|女|38', [L.size]: 38 },
  }, '1138-19|黑色|女'), false);
});

test('AC-MFS2 货品回读：公式列没跟上就等待重试，直到 编号 变成新值', async () => {
  const stale = productOf('1138-39|黑色|女');
  const fresh = productOf('1138-19|黑色|女');
  let reads = 0;
  const sleeps = [];
  const warnings = [];
  const out = await settleProductRead({
    readGateway: { get: async () => { reads += 1; return reads === 1 ? stale : fresh; } },
    recordId: 'p1', record: stale,
    config: { maxAttempts: 4, delayMs: 5 },
    sleep: async (ms) => { sleeps.push(ms); },
    logger: (...args) => { warnings.push(args); },
  });
  assert.equal(out.fields[P.number], '1138-19|黑色|女');
  assert.equal(reads, 2, '第一次重读拿到新公式后即停');
  assert.deepEqual(sleeps, [5, 5], '第一次重读仍是旧值 ⇒ 再等一次拿到新值');
  assert.equal(warnings.length, 0);
});

test('AC-MFS3 货品回读：到上限仍未跟上 ⇒ 保留最后一条并如实告警', async () => {
  const stale = productOf('1138-39|黑色|女');
  let reads = 0;
  const warnings = [];
  const out = await settleProductRead({
    readGateway: { get: async () => { reads += 1; return stale; } },
    recordId: 'p1', record: stale,
    config: { maxAttempts: 3, delayMs: 0 },
    sleep: async () => {},
    logger: (event, payload) => { warnings.push([event, payload]); },
  });
  assert.equal(out.fields[P.number], '1138-39|黑色|女');
  assert.equal(reads, 2, 'maxAttempts=3 ⇒ 初始 + 2 次重读');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'mirror.formula_sync.unsettled');
  assert.equal(warnings[0][1].table_key, 'product');
});

test('AC-MFS4 关联实时库存行：库存键没跟上就重试回读刷新，跟上后停', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', productOf('1138-19|黑色|女'));
  store.upsert('liveInventory', {
    record_id: 'l1',
    fields: {
      [L.product]: [{ record_ids: ['p1'] }],
      [L.stockKey]: '1138-39|黑色|女|38', [L.size]: 38,
    },
  });
  let calls = 0;
  const refreshRecord = async (_gateway, _tableKey, recordId) => {
    calls += 1;
    const row = store.get('liveInventory', recordId);
    store.upsert('liveInventory', {
      record_id: recordId,
      fields: {
        ...row.fields,
        [L.stockKey]: calls === 1 ? '1138-39|黑色|女|38' : '1138-19|黑色|女|38',
      },
    });
    return true;
  };
  const out = await refreshLiveInventoryForProducts({
    mirror: store, readGateway: {},
    actionList: [{ record_id: 'p1', action: 'record_edited' }],
    refreshRecord, formulaSync: { maxAttempts: 4, delayMs: 0 }, sleep: async () => {},
  });
  assert.deepEqual(out, { matched: 1, refreshed: 1 });
  assert.equal(calls, 2, '第一次回读仍是旧库存键 ⇒ 重试一次');
  assert.equal(store.get('liveInventory', 'l1').fields[L.stockKey], '1138-19|黑色|女|38');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MFS5 货品事件同步：回读时等公式列跟上，再写入镜像并刷新关联库存', async () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', productOf('1138-39|黑色|女'));
  const stale = productOf('1138-39|黑色|女');
  const fresh = productOf('1138-19|黑色|女');
  let reads = 0;
  let dependents = null;
  const sync = createMirrorSync({
    mirror: store,
    readGateway: { get: async () => { reads += 1; return reads === 1 ? stale : fresh; } },
    tables: ['product', 'liveInventory'],
    refreshProductDependents: async (args) => { dependents = args; },
    formulaSync: { maxAttempts: 3, delayMs: 0 },
    sleep: async () => {},
  });
  const out = await sync.applyTableChanges(
    V1_BITABLE_SCHEMA.tables.product.tableId,
    [{ record_id: 'p1', action: 'record_edited' }],
  );
  assert.deepEqual(out, { applied: 1 });
  assert.equal(reads, 2, '第一次回读公式是旧的 ⇒ 重试一次拿到新编号');
  assert.equal(store.get('product', 'p1').fields[P.number], '1138-19|黑色|女');
  assert.ok(dependents, '货品事件仍触发关联实时库存刷新');
  fs.rmSync(dir, { recursive: true, force: true });
});
