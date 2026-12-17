'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');

process.env.LARK_AGENT_APP_ID = process.env.LARK_AGENT_APP_ID || 'cli_perf';
process.env.LARK_AGENT_APP_SECRET = process.env.LARK_AGENT_APP_SECRET || 'perf_secret';
process.env.LARK_WEB_AUTH_ENABLED = 'true';
process.env.LARK_WEB_SESSION_SECRET = 'perf_session_secret';
delete process.env.WORKBENCH_ALLOWED_OPEN_IDS;

const { can } = require('../src/config/permissions');
const { SCAN_PRODUCT_PERFORMANCE: P } = require('../src/config/scanProductPerformance');
const { metricsFromProductFields, groupMetricsFromFieldSets, summarizeSizeSales, createScanProductPerformanceService } = require('../src/services/scanProductPerformanceService');
const { productPerformanceHtml, PRODUCT_PERFORMANCE_STYLE } = require('../src/views/scanPage/productPerformance');

const text = (value) => [{ text: value, type: 'text' }];
const PRODUCT_1 = {
  '采购数量': 16, '销售数量': 16, '累计成本': 1430, '累计销售': 2322,
  '盈亏判断': text('盈利'), '盈亏平衡数': 9.59731543624161,
};
const PRODUCT_2 = {
  '采购数量': 4, '销售数量': 5, '累计成本': 100, '累计销售': 300,
  '盈亏判断': text('盈利'), '盈亏平衡数': 1.67,
};

const ledgerRow = (recordId, size, behavior, quantity) => ({ fields: {
  'record ID': text(recordId), '尺码': text(size), '库存行为': text(behavior), '变动数量': quantity,
} });

test('货品表现权限：只有管理员', () => {
  assert.equal(can('管理员', P.permission), true);
  assert.equal(can('店员', P.permission), false);
  assert.equal(can('结算人', P.permission), false);
  assert.equal(can('', P.permission), false);
});

test('单品指标直接读货品信息六个公式字段，不重算盈亏', () => {
  assert.deepEqual(metricsFromProductFields(PRODUCT_1), {
    purchaseQuantity: 16, salesQuantity: 16, cumulativeCost: 1430, cumulativeSales: 2322,
    profitJudgement: '盈利', breakEvenQuantity: 9.59731543624161,
  });
  assert.deepEqual(metricsFromProductFields({}), {
    purchaseQuantity: 0, salesQuantity: 0, cumulativeCost: 0, cumulativeSales: 0,
    profitJudgement: '', breakEvenQuantity: null,
  });
});

test('货品组：四个可加指标求和，盈亏判断与盈亏平衡数按汇总值派生', () => {
  const m = groupMetricsFromFieldSets([PRODUCT_1, PRODUCT_2], 40);
  assert.equal(m.purchaseQuantity, 20);
  assert.equal(m.salesQuantity, 21);
  assert.equal(m.cumulativeCost, 1530);
  assert.equal(m.cumulativeSales, 2622);
  assert.equal(m.profitJudgement, '盈利');
  assert.equal(m.breakEvenQuantity, 38.25);
  const none = groupMetricsFromFieldSets([{}], 0);
  assert.equal(none.profitJudgement, '');
  assert.equal(none.breakEvenQuantity, null);
});

test('按尺码销售：record ID 匹配；销售减少−销售增加；其它行为和别的货品忽略', () => {
  const rows = [
    ledgerRow('prod_1', '42', '销售减少', 4),
    ledgerRow('prod_1', '42', '销售增加', 1),
    ledgerRow('prod_1', '39', '销售减少', 1),
    ledgerRow('prod_1', '43', '手工调增', 99),
    ledgerRow('prod_x', '40', '销售减少', 99),
    ledgerRow('prod_1', '', '销售减少', 2),
  ];
  assert.deepEqual(summarizeSizeSales(rows, ['prod_1']), [
    { size: '39', quantity: 1 },
    { size: '42', quantity: 3 },
    { size: '未标尺码', quantity: 2 },
  ]);
});

test('服务单品：getFresh 读最新公式 + listByFilterFresh 按记录ID筛库存流水', async () => {
  const calls = [];
  const gateway = {
    getFresh: async (table, id) => { calls.push(['getFresh', table, id]); return { fields: PRODUCT_1 }; },
    listByFilterFresh: async (table, filter, options) => {
      calls.push(['filter', table, filter, options]);
      return filter.includes('prod_1') ? [ledgerRow('prod_1', '42', '销售减少', 4), ledgerRow('prod_1', '42', '销售增加', 1)] : [];
    },
  };
  const svc = createScanProductPerformanceService({ gateway });
  const out = await svc.getForProduct('prod_1');
  assert.equal(out.metrics.salesQuantity, 16);
  assert.equal(out.metrics.profitJudgement, '盈利');
  assert.deepEqual(out.sizeSales, [{ size: '42', quantity: 3 }]);
  assert.deepEqual(calls[0], ['getFresh', 'product', 'prod_1']);
  assert.ok(calls[1][2].includes('record ID') && calls[1][2].includes('prod_1'));
  assert.deepEqual(calls[1][3].fieldNames, ['record ID', '尺码', '库存行为', '变动数量']);
});

test('服务货品组：成员去重，公式字段求和，单价取货品组，尺码合并', async () => {
  const getFreshCalls = [];
  const filterCalls = [];
  const byId = { prod_1: PRODUCT_1, prod_2: PRODUCT_2 };
  const gateway = {
    getFresh: async (table, id) => { getFreshCalls.push(id); return { fields: byId[id] }; },
    listByFilterFresh: async (table, filter) => {
      filterCalls.push(filter);
      if (filter.includes('prod_1')) return [ledgerRow('prod_1', '42', '销售减少', 4), ledgerRow('prod_1', '43', '销售减少', 1)];
      return [ledgerRow('prod_2', '42', '销售减少', 2), ledgerRow('prod_2', '44', '销售减少', 1)];
    },
  };
  const svc = createScanProductPerformanceService({ gateway });
  const group = { recordId: 'g1', price: 40, members: [{ recordId: 'prod_1' }, { recordId: 'prod_2' }, { recordId: 'prod_1' }] };
  const out = await svc.getForGroup(group);
  assert.deepEqual(getFreshCalls.sort(), ['prod_1', 'prod_2']);
  assert.equal(filterCalls.length, 2, '成员去重，不重复查流水');
  assert.equal(out.metrics.purchaseQuantity, 20);
  assert.equal(out.metrics.cumulativeCost, 1530);
  assert.equal(out.metrics.profitJudgement, '盈利');
  assert.equal(out.metrics.breakEvenQuantity, 38.25);
  assert.deepEqual(out.sizeSales, [
    { size: '42', quantity: 6 },
    { size: '43', quantity: 1 },
    { size: '44', quantity: 1 },
  ]);
});

test('共享渲染函数：一份 HTML，单品/货品组同一模式，缺失盈亏判断显示 —', () => {
  const html = productPerformanceHtml({ metrics: metricsFromProductFields(PRODUCT_1), sizeSales: [{ size: '39', quantity: 1 }, { size: '42', quantity: 3 }] });
  assert.ok(html.includes('data-view="product-performance"'));
  assert.equal((html.match(/data-pp-metric=/g) || []).length, 6);
  for (const word of ['采购数量', '销售数量', '累计成本', '累计销售', '盈亏判断', '盈亏平衡数', '尺码表现', '盈利', '9.60', '¥1,430', '¥2,322']) assert.ok(html.includes(word), word);
  assert.equal((html.match(/class="pp-chart-col"/g) || []).length, 2);
  assert.ok(html.includes('data-pp-size="39"') && html.includes('data-pp-quantity="1"'));
  assert.ok(html.includes('class="pp-chart-bar" style="height:29px"'), '1/3 最大值 -> 29px');
  assert.ok(html.includes('class="pp-chart-bar" style="height:86px"'), '最大值 -> 86px');
  assert.ok(html.includes('pp-sizes-total') && html.includes('合计 4'));
  assert.equal(html.includes('pp-size-table'), false);
  assert.equal(html.includes('净销量 ='), false);
  assert.ok(PRODUCT_PERFORMANCE_STYLE.includes('.pp-metrics'));
  const blank = productPerformanceHtml({ metrics: { purchaseQuantity: 0, salesQuantity: 0, cumulativeCost: 0, cumulativeSales: 0, profitJudgement: '', breakEvenQuantity: null }, sizeSales: [] });
  assert.ok(blank.includes('pp-value--blank'));
  assert.ok(blank.includes(P.emptySizeText));
  const zero = productPerformanceHtml({ metrics: metricsFromProductFields(PRODUCT_1), sizeSales: [{ size: '40', quantity: 0 }] });
  assert.ok(zero.includes('pp-chart-bar--empty'), '0 双不画柱，只显示短基线');
  assert.ok(zero.includes('>0 双<'));
});

// ---- route wiring ----
const authorizationService = require('../src/services/authorizationService');
const realResolveActor = authorizationService.resolveActor;
let resolveActorStub = null;
authorizationService.resolveActor = (args) => (resolveActorStub ? resolveActorStub(args) : realResolveActor(args));
const costPath = require.resolve('../src/services/scanPageCost');
require.cache[costPath] = { id: costPath, filename: costPath, loaded: true, exports: { costTextOf: async () => '¥65' } };
const { createScanPageRouter } = require('../src/routes/scanPage');
const { createGroupScanPageRouter } = require('../src/routes/groupScanPage');
const { SCAN_PAGE } = require('../src/config/scanPage');

const cookie = (() => {
  const payload = Buffer.from(JSON.stringify({ open_id: 'ou_perf', name: 'perf', exp: Date.now() + 36e5 })).toString('base64url');
  const sig = crypto.createHmac('sha256', 'perf_session_secret').update(payload).digest('base64url');
  return 'workbench_session=' + payload + '.' + sig;
})();
const VIEW = {
  found: true, number: '89975|黑色|男', item_no: '89975', color: '黑色', category_name: '棉鞋',
  category_code: '男', price_text: '¥149', total: 6, columns: [{ key: '门盒', label: '门盒' }, { key: '样品', label: '样品' }],
  rows: [{ size_text: '42', cells: [{ key: '门盒', count: 1 }, { key: '样品', count: 0 }], total: 1, missing: false }],
  missing_count: 0, sizes_degraded: false, notes: [], updated_at_text: 't', product_record_id: 'prod_1',
};
const performance = () => ({ metrics: metricsFromProductFields(PRODUCT_1), sizeSales: [{ size: '39', quantity: 1 }, { size: '42', quantity: 3 }] });

const withServer = async (router, basePath, run) => {
  const app = express();
  app.use((req, res, next) => {
    const raw = String(req.get('x-test-role') || '').toLowerCase();
    if (raw === 'admin') req.workbenchActor = { role: '管理员' };
    else if (raw === 'staff') req.workbenchActor = { role: '店员' };
    next();
  });
  app.use(basePath, router);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  server.keepAliveTimeout = 1;
  try { await run('http://127.0.0.1:' + server.address().port); }
  finally { await new Promise((resolve) => server.close(resolve)); }
};
const get = (base, path, role) => fetch(base + path, { headers: { cookie, ...(role ? { 'x-test-role': role } : {}) } });

test('裸扫码 /r：管理员有共享货品表现卡；店员/销售领域不读也不返回', async () => {
  const calls = [];
  const router = createScanPageRouter({ gateway: null, config: SCAN_PAGE, startSnapshot: false, service: { lookup: async () => VIEW }, writeService: false, performanceService: { getForProduct: async (id) => { calls.push(id); return performance(); } } });
  await withServer(router, '/r', async (base) => {
    const admin = await get(base, '/r/prod_1?from=inventory', 'admin');
    const adminHtml = await admin.text();
    assert.equal(admin.status, 200);
    assert.ok(adminHtml.includes('data-view="product-performance"'));
    assert.ok(adminHtml.includes('采购数量'));
    assert.deepEqual(calls, ['prod_1']);
    const staff = await get(base, '/r/prod_1?from=inventory', 'staff');
    assert.equal((await staff.text()).includes('data-view="product-performance"'), false);
    assert.equal((await get(base, '/r/prod_1?from=inventory', 'staff')).status, 200);
    assert.deepEqual(calls, ['prod_1'], '店员不触发读取');
    const sales = await get(base, '/r/prod_1?from=sales', 'admin');
    assert.equal((await sales.text()).includes('data-view="product-performance"'), false);
    assert.deepEqual(calls, ['prod_1'], '销售领域不读货品表现');
  });
});

test('裸扫码 /g：管理员组级汇总用同一渲染；店员和成员选择页不显示', async () => {
  const calls = [];
  const GROUP = { recordId: 'rec_g1', name: 'JXN9573', total: 2, price: 40, members: [{ recordId: 'rec_a', number: '9573-28', total: 2 }, { recordId: 'rec_b', number: '9573-45', total: 0 }] };
  const router = createGroupScanPageRouter({ gateway: {}, service: { get: async (id) => (id === 'rec_g1' ? GROUP : null) }, scanPageService: { lookup: async () => null }, performanceService: { getForGroup: async (g) => { calls.push(g.recordId); return performance(); } } });
  await withServer(router, '/g', async (base) => {
    const admin = await get(base, '/g/rec_g1', 'admin');
    const adminHtml = await admin.text();
    assert.equal(admin.status, 200);
    assert.ok(adminHtml.includes('data-view="product-performance"'));
    assert.ok(adminHtml.includes('尺码表现'));
    assert.deepEqual(calls, ['rec_g1']);
    const staff = await get(base, '/g/rec_g1', 'staff');
    assert.equal((await staff.text()).includes('data-view="product-performance"'), false);
    assert.deepEqual(calls, ['rec_g1'], '店员不触发组聚合');
    const picker = await get(base, '/g/rec_g1?from=sales', 'admin');
    assert.equal((await picker.text()).includes('data-view="product-performance"'), false);
    assert.deepEqual(calls, ['rec_g1'], '成员选择页不读组表现');
  });
});

const signedCookie = (name, openId='ou_login_other_namespace') => {
  const payload = Buffer.from(JSON.stringify({ open_id: openId, name, exp: Date.now() + 36e5 })).toString('base64url');
  const sig = crypto.createHmac('sha256', 'perf_session_secret').update(payload).digest('base64url');
  return 'workbench_session=' + payload + '.' + sig;
};

test('扫码页 admin gate：open_id 对不上时按姓名认出赵瑞玲（管理员），成本+货品表现一起出来', async () => {
  const actorCalls = [];
  const perfCalls = [];
  resolveActorStub = async (args) => { actorCalls.push(args); return { name: '赵瑞玲', role: '考勤人', roleNames: ['考勤人', '管理员'] }; };
  try {
    const router = createScanPageRouter({ gateway: {}, config: SCAN_PAGE, startSnapshot: false, service: { lookup: async () => VIEW }, writeService: false, performanceService: { getForProduct: async (id) => { perfCalls.push(id); return performance(); } } });
    await withServer(router, '/r', async (base) => {
      const res = await fetch(base + '/r/prod_1?from=inventory', { headers: { cookie: signedCookie('赵瑞玲') } });
      const html = await res.text();
      assert.equal(res.status, 200);
      assert.ok(html.includes('data-view="product-performance"'), '按姓名兜底认管理员后应展示货品表现');
      assert.ok(html.includes('data-view="product-cost"'), '同一个 actor 后成本也应恢复');
      assert.deepEqual(perfCalls, ['prod_1']);
      assert.equal(actorCalls.length, 1, '同一请求成本/表现共用一次 actor 解析');
      assert.equal(actorCalls[0].name, '赵瑞玲', 'resolveActor 必须带姓名兜底');
      assert.ok(actorCalls[0].openId, '原来的 openId 也保留');
    });
  } finally { resolveActorStub = null; }
});

test('货品组扫码页 admin gate：同样带姓名兜底并按 roleNames 判断', async () => {
  const actorCalls = [];
  resolveActorStub = async (args) => { actorCalls.push(args); return { name: '赵瑞玲', role: '考勤人', roleNames: ['考勤人', '管理员'] }; };
  try {
    const GROUP = { recordId: 'rec_g1', name: 'JXN9573', total: 2, price: 40, members: [{ recordId: 'rec_a', number: '9573-28', total: 2 }] };
    const router = createGroupScanPageRouter({ gateway: {}, service: { get: async () => GROUP }, scanPageService: { lookup: async () => null }, performanceService: { getForGroup: async () => performance() } });
    await withServer(router, '/g', async (base) => {
      const res = await fetch(base + '/g/rec_g1', { headers: { cookie: signedCookie('赵瑞玲') } });
      const html = await res.text();
      assert.equal(res.status, 200);
      assert.ok(html.includes('data-view="product-performance"'));
      assert.equal(actorCalls.length, 1);
      assert.equal(actorCalls[0].name, '赵瑞玲');
    });
  } finally { resolveActorStub = null; }
});
