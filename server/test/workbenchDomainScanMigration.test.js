'use strict';
/**
 * 2026-10-27 扫一扫按领域拆分后的新 IA 哨兵。
 * 旧测试（全局扫一扫 / 领域切换条 / 旧 tab 顺序）已随行为变更退役；
 * 本文件钉住新结构 + 领域扫码入口 + 裸扫码默认库存。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

test('新 IA：一级 tab = 销售 · 供应 · 库存 · 分析 · 营销 · 配置，没有全局扫一扫', () => {
  const tabs = read('public/workbench/config/tabs.js');
  for (const label of ["label: '销售'", "label: '供应'", "label: '库存'", "label: '分析'", "label: '营销'", "label: '配置'"]) {
    assert.ok(tabs.includes(label), `缺少一级 tab：${label}`);
  }
  assert.equal(tabs.includes("module: 'scan'"), false, '全局扫一扫一级 tab 必须退场');
  assert.equal((tabs.match(/module: '/g) || []).length, 6, '一级 tab 只能有 6 个模块（2026-12-29 新增营销）');
  assert.equal(tabs.includes("label: '采购'"), false, '采购已改名为供应');
  // ⭐ 2026-11-07：每个一级 tab 必须在 main.js 的 modules 表里注册，否则点击会报
  //   「未知工作台模块：<id>」。
  const mainJs = read('public/workbench/main.js');
  for (const moduleId of ['sales', 'inventory', 'purchase', 'product', 'analysis', 'marketing']) {
    assert.ok(mainJs.includes(`['${moduleId}', createDomainModule('${moduleId}')]`),
      `一级 tab ${moduleId} 未在 main.js 注册`);
  }
});

test('新 IA：销售 / 供应直接是卡片；分析 5 张卡；库存直接是调整模块', () => {
  const domains = read('public/workbench/config/domains.js');
  // 2026-12-18：销售 tab = 鞋类 / 配品 / 资金 三个分组容器 + 三按钮操作卡
  const salesBlock = domains.slice(domains.indexOf("id: 'sales'"), domains.indexOf('// ── ② 库存'));
  const salesTitles = ['首次销售', '售后', '配品销售', '每日现金', '费用填写'];
  for (const title of salesTitles) assert.ok(salesBlock.includes("title: '" + title + "'"), '销售缺卡片：' + title);
  const positions = salesTitles.map((title) => salesBlock.indexOf("title: '" + title + "'"));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), '销售卡片顺序必须稳定');
  assert.ok(salesBlock.includes('groups: ['), '销售改用 groups 分组容器');
  assert.match(salesBlock, /id: 'sales-shoes',[\s\S]*?title: '鞋类'/, '鞋类分组');
  assert.match(salesBlock, /id: 'sales-accessory',[\s\S]*?title: '配品'/, '配品分组');
  assert.match(salesBlock, /id: 'sales-funds',[\s\S]*?title: '资金'/, '资金分组');
  const groupIds = ['sales-shoes', 'sales-accessory', 'sales-funds'].map((id) => salesBlock.indexOf("id: '" + id + "'"));
  assert.deepEqual(groupIds, [...groupIds].sort((a, b) => a - b), '分组顺序：鞋类 → 配品 → 资金');
  for (const label of ['钱货交割', '录单修改', '草稿箱']) assert.ok(salesBlock.includes("label: '" + label + "'"), '缺操作按钮：' + label);
  assert.match(salesBlock, /ariaLabel: '鞋类操作',[\s\S]*?钱货交割[\s\S]*?录单修改[\s\S]*?草稿箱/, '三按钮同一张卡');
  assert.match(domains, /label: '扫描二维码', scanRealm: 'sales'/, '鞋类销售卡必须有扫码按钮');
  assert.match(domains, /label: '扫描二维码', scanAfterSales: true/, '售后单卡必须有扫码按钮');
  assert.match(domains, /label: '输入货号', href: '\/workbench\/manual-entry\.html\?realm=sales'/, '鞋类销售卡必须有输入货号按钮');
  assert.match(domains, /label: '输入货号', href: '\/workbench\/manual-entry\.html\?realm=afterSales'/, '售后单卡必须有输入货号按钮');
  assert.equal(domains.includes("id: 'sales-orders'"), false, '订单列表子 tab 已删除');
  assert.ok(domains.includes("scanRealm: 'sales'"), '销售鞋类必须接领域扫码');
  assert.ok(domains.includes("scanAfterSales: true"), '售后单扫码卡必须接售后扫一扫');
  assert.ok(domains.includes("href: '/workbench/sales-drafts.html'"), '草稿单要有独立页');

  // 供应：鞋类宽卡 3 个动作（一行三等分）+ 配品宽卡 + 货款独立卡（仅结算人），无录单子 tab
  const supplyBlock = domains.slice(domains.indexOf('// ── ③ 供应'), domains.indexOf('// ── ④ 配置'));
  assert.match(supplyBlock, /title: '鞋类'[\s\S]*?actions: \[/, '鞋类必须是动作宽卡');
  assert.doesNotMatch(supplyBlock, /actionColumns: 2/, '三个按钮要一行三等分，不再是 2 列网格');
  assert.match(supplyBlock, /label: '采购', href: '\/workbench\/procurement\.html'/, '采购必须打开采购页');
  assert.match(supplyBlock, /label: '验收', href: '\/workbench\/purchase-acceptance\.html'/, '验收必须跳独立验收页');
  assert.match(supplyBlock, /label: '退货', href: '\/workbench\/return\.html'/, '退货进入退货工作台页，不再一点就扫码');
  assert.match(supplyBlock, /title: '货款支付'[\s\S]*?href: '\/workbench\/supplier-payment\.html'/, '货款支付独立卡 → 站内交易流水页');
  assert.match(supplyBlock, /title: '货款支付'[\s\S]*?permission: 'purchase\.payment\.read'/, '货款支付只对结算人');
  assert.equal(supplyBlock.includes('PURCHASE_TRANSACTION_FORM_URL'), false, '货款支付卡不再直接跳表单（付款链接在供应商旁）');
  const actionLabels = ['采购', '验收', '退货'].map((label) => supplyBlock.indexOf("label: '" + label + "'"));
  assert.deepEqual(actionLabels, [...actionLabels].sort((a, b) => a - b), '鞋类按钮顺序必须是采购/验收/退货');
  assert.equal(supplyBlock.includes("label: '货款'"), false, '货款已拆成独立卡，不在鞋类按钮里');
  assert.ok(supplyBlock.includes("title: '配品'"), '配品宽卡保留');
  assert.equal(supplyBlock.includes("title: '采购·配品'"), false, '不再叫采购·配品');
  assert.equal(domains.includes("id: 'purchase-supplier-money'"), false, '供应分析已移到分析 Tab');
  assert.equal(domains.includes("id: 'purchase-suppliers'"), false, '供应商名录已移到分析 Tab');

  // 库存：不再有子 tab，直接 inventory-adjustment
  const inventoryBlock = domains.slice(domains.indexOf("id: 'inventory'"), domains.indexOf('// ── ③ 供应'));
  assert.ok(inventoryBlock.includes("kind: 'inventory-adjustment'"));
  assert.equal(inventoryBlock.includes("kind: 'inventory-ledger'"), false, '库存分析已移到分析 Tab');

  // 分析：6 张卡（2026-12-10 加「实时库存」并改名），无子 tab 内容页
  for (const title of ['实时库存', '销售分析', '供应分析', '库存分析', '客户往来', '供应商名录']) {
    assert.ok(domains.includes("title: '" + title + "'"), '分析缺卡片：' + title);
  }
  assert.ok(domains.includes("kind: 'analysis-hub'"), '分析必须是 hub');
  assert.equal((domains.match(/kind: 'analysis-hub'/g) || []).length, 1, '分析只有一个页面');
  assert.ok(domains.includes("module: 'sales-query'")
    && domains.includes("module: 'inventory-ledger'") && domains.includes("module: 'customer-funds'"), '分析卡片必须接既有模块');
  assert.ok(domains.includes("title: '供应分析', href: SUPPLY_OVERVIEW_PAGE_URL"), '供应分析点一下直接外链飞书供应总览');
  assert.equal(domains.includes("module: 'supplier-balance'"), false, '交易流水已从分析移走，不在分析模块里');

  const render = read('public/workbench/features/procurement/render.js');
  assert.equal(render.includes('data-pr-scan-disabled'), false, '采购扫一扫占位已移除');
  assert.equal(domains.includes('hidden: true'), false, '不再有 hidden 子页');
  const page = read('public/workbench/purchase-acceptance.html');
  assert.ok(page.includes('createOrdersModule({ mode: \'purchase\' })'), '验收独立页必须复用既有订单模块');
  assert.ok(read('public/workbench/manual-entry.html').includes('manual-entry-app'), '输入货号页存在');
});

test('领域扫码入口：真实 JSAPI + 扫完带 from 跳转', () => {
  const launch = read('public/workbench/features/scan/launch.js');
  assert.ok(launch.includes('tt.scanCode'), '必须调用飞书 tt.scanCode');
  assert.ok(launch.includes("searchParams.set('from'"), '扫完必须把领域写进 from');
  assert.ok(launch.includes('jsapi-signature'), '必须走既有签名接口');
});

test('扫码页按领域显示：不再渲染全局领域切换条；裸扫码默认库存', () => {
  const page = read('src/views/scanPage/index.js');
  const realm = read('src/views/scanPageRealm.js');
  assert.equal(/\$\{realmBarHtml\(/.test(page), false, '页面不得再渲染领域切换条');
  assert.equal(/\$\{noScriptHtml\(\)\}/.test(page), false, '页面不得再渲染领域切换 noscript');
  assert.match(realm, /const DEFAULT_REALM = 'inventory';/, '裸扫码默认库存');
});
