'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkbenchReturnWorkspaceService } = require('../src/services/workbenchReturnWorkspaceService');
const { waitForPendingPurchaseBackgrounds } = require('../src/services/purchaseWriteBackgroundService');

const memoryStore = () => {
  let row = null;
  return {
    async get() { return row; },
    async update(openId, mutator) { row = { ...(row || {}), ...(mutator(row || {}) || {}) }; return row; },
    row: () => row,
  };
};

const fakeEngine = () => {
  const calls = [];
  return {
    calls,
    async openDraft({ orderKey }) { calls.push(['open', orderKey]); return { ok: true, orderKey }; },
    async addItem({ item }) { calls.push(['add', item]); return { ok: true }; },
    async submitDraft({ orderKey }) { calls.push(['submit', orderKey]); return { ok: true, summary: { batch_count: 1 } }; },
  };
};

const fakeSessions = () => ({
  idOf: (id) => `session_${id}`,
  store: { async update() { return {}; } },
});

test('退货工作台 service：加货 / 删货 / 读草稿', async () => {
  const store = memoryStore();
  const service = createWorkbenchReturnWorkspaceService({
    longDraftStore: store, writeService: { sessions: fakeSessions() }, engine: fakeEngine(),
    scanPageService: { async lookup() { return { found: false }; } },
  });
  await service.addItem('ou_a', {
    productRecordId: 'p1', number: 'A1', itemNo: 'A1', color: '黑色',
    supplierRecordId: 's1', entries: [{ size: '39', quantity: 2 }], amountCents: 16000, amountSource: 'auto', returnReason: '尺码不合',
  });
  let draft = await service.getDraft('ou_a');
  assert.equal(draft.items.length, 1);
  assert.equal(draft.totalQuantity, 2);
  assert.equal(draft.totalAmountCents, 16000);
  await service.addItem('ou_a', { productRecordId: 'p1', entries: [{ size: '39', quantity: 3 }], amountCents: 24000 });
  draft = await service.getDraft('ou_a');
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].entries[0].quantity, 3);
  await service.removeItem('ou_a', 'p1');
  assert.equal((await service.getDraft('ou_a')).items.length, 0);
});

test('退货工作台 service：提交按供应商拆批，每个货品金额随 item 带进引擎', async () => {
  const store = memoryStore();
  const engine = fakeEngine();
  const service = createWorkbenchReturnWorkspaceService({
    longDraftStore: store, writeService: { sessions: fakeSessions() }, engine,
    scanPageService: { async lookup() { return { found: false }; } },
  });
  await service.addItem('ou_a', { productRecordId: 'p1', supplierRecordId: 's1', entries: [{ size: 39, quantity: 2 }], amountCents: 16000 });
  await service.addItem('ou_a', { productRecordId: 'p2', supplierRecordId: 's2', entries: [{ size: 40, quantity: 1 }], amountCents: 8000 });
  const result = await service.submit('ou_a', { requestId: 'r1', submitKey: 'k1' });
  assert.equal(result.queued, true, '页面立刻回执，写库在后台');
  await waitForPendingPurchaseBackgrounds();
  const adds = engine.calls.filter((call) => call[0] === 'add').map((call) => call[1]);
  assert.equal(adds.length, 2);
  assert.equal(adds.find((item) => item.product_record_id === 'p1').amount_cents, 16000);
  assert.equal((await service.getDraft('ou_a')).items.length, 0, '全部成功后才清空长期草稿');
});

test('退货工作台 service：加载货品只返回有可退库存的尺码', async () => {
  const service = createWorkbenchReturnWorkspaceService({
    longDraftStore: memoryStore(),
    writeService: { sessions: fakeSessions() }, engine: fakeEngine(),
    scanPageService: { async lookup() { return {
      found: true, number: '832-500|黑色|男', item_no: '832-500', color: '黑色',
      supplier_record_id: 's1', supplier_name: '供应商甲', cost_amount: 80,
      rows: [{ size_text: '39', total: 2 }, { size_text: '40', total: 0 }, { size_text: '未知', total: 1, unknown_size: true }],
    }; } },
  });
  const product = await service.loadProduct('p1');
  assert.equal(product.costAmount, 80);
  assert.deepEqual(product.rows, [{ size: '39', total: 2 }]);
});

test('退货工作台 service：合计金额按每行 amountCents 求和写进 order_amount（回归：曾写成 0）', async () => {
  const store = memoryStore();
  const seen = [];
  const spySessions = {
    idOf: (id) => `session_${id}`,
    store: { async update(id, mutator) { const next = mutator({}) || {}; seen.push(next); return next; } },
  };
  const service = createWorkbenchReturnWorkspaceService({
    longDraftStore: store, writeService: { sessions: spySessions }, engine: fakeEngine(),
    scanPageService: { async lookup() { return { found: false }; } },
  });
  await service.addItem('ou_a', { productRecordId: 'p1', supplierRecordId: 's1', entries: [{ size: 40, quantity: 1 }], amountCents: 11000 });
  await service.addItem('ou_a', { productRecordId: 'p2', supplierRecordId: 's1', entries: [{ size: 36, quantity: 1 }], amountCents: 109500 });
  await service.submit('ou_a', { requestId: 'r_amt', submitKey: 'k_amt' });
  await waitForPendingPurchaseBackgrounds();
  assert.ok(JSON.stringify(seen).includes('1205'), '合计金额必须是 1205（不是 0）');
});

test('退货工作台 service：卖完先要下架确认（needsDelist），确认后才写库并调下架服务', async () => {
  const engine = fakeEngine();
  const delisted = [];
  const service = createWorkbenchReturnWorkspaceService({
    longDraftStore: memoryStore(),
    writeService: { sessions: fakeSessions() }, engine,
    scanPageService: { async lookup() { return { found: false }; } },
    delistPort: { async submit({ recordId }) { delisted.push(recordId); return { ok: true }; } },
  });
  await service.addItem('ou_a', {
    productRecordId: 'p1', supplierRecordId: 's1', stockTotal: 1,
    entries: [{ size: 40, quantity: 1 }], amountCents: 11000,
  });
  const first = await service.submit('ou_a', { requestId: 'r_d', submitKey: 'k_d' });
  assert.equal(first.needsDelist, true, '卖完必须先确认下架');
  assert.equal(engine.calls.length, 0, '未确认下架前一个字都不写');
  assert.equal(first.candidates.length, 1);
  const second = await service.submit('ou_a', {
    requestId: 'r_d', submitKey: 'k_d', delistConfirmed: true, delistProductIds: ['p1'],
  });
  assert.equal(second.ok, true);
  await waitForPendingPurchaseBackgrounds();
  assert.deepEqual(delisted, ['p1'], '提交成功后按勾选下架（与销售同一套服务）');
});

test('退货工作台 service：服务端同步校验（尺码认不出 / 数量超上限 ⇒ 400 且零写入）', async () => {
  const engine = fakeEngine();
  const service = createWorkbenchReturnWorkspaceService({
    longDraftStore: memoryStore(),
    writeService: { sessions: fakeSessions() }, engine,
    scanPageService: { async lookup() { return { found: false }; } },
  });
  await assert.rejects(
    () => service.addItem('ou_a', { productRecordId: 'p1', entries: [{ size: '', quantity: 1 }] }),
    (error) => error.statusCode === 400 && error.code === 'size_unknown',
    '空尺码必须当场拦（与旧扫码链路同一套规则）',
  );
  await assert.rejects(
    () => service.addItem('ou_a', { productRecordId: 'p1', entries: [{ size: 40, quantity: 1000 }] }),
    (error) => error.statusCode === 400 && error.code === 'quantity_invalid',
    '数量超上限必须当场拦（不是只靠页面加减框）',
  );
  assert.equal(engine.calls.length, 0, '校验命中一个字都没写');
});

test('退货工作台 service：出图链路必须接线（源码哨兵，防再退回 no_image_pipeline）', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'workbenchReturnWorkspaceService.js'), 'utf8');
  assert.match(source, /require\('\.\/purchaseReturnImageWiring'\)/, '必须复用扫码页那份出图装配件');
  assert.match(source, /purchaseReturnOptions:\s*resolvePurchaseReturnImageOptions\(/, '必须把 purchaseReturnOptions 传给写服务（否则 webhooks 恒为空）');
});
