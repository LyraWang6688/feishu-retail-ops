'use strict';

/**
 * 供应 tab 卡片（2026-12-10 业务负责人口径）：
 *   · 鞋类 = 3 个按钮（采购 / 验收 / 退货），一行三等分 —— 和「配置 → 货品资料」同形态；
 *   · 货款支付 = 单独一张卡，点进站内「交易流水」；每家供应商名字旁有「付款」→ 现行飞书表单；
 *   · 货款支付只对「结算人」开放（管理员也不看，与每日现金同口径）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { canAny } = require('../src/config/permissions');

const DOMAINS = fs.readFileSync(
  path.join(__dirname, '..', 'public/workbench/config/domains.js'),
  'utf8',
);

test('AC-SUP-1 鞋类恰好 3 个动作：采购 / 验收 / 退货，且不再含「货款」', () => {
  const supply = DOMAINS.slice(DOMAINS.indexOf('// ── ③ 供应'), DOMAINS.indexOf('// ── ④ 配置'));
  const block = supply.match(/title: '鞋类',([\s\S]*?)\n          \},\n/);
  assert.ok(block, '必须能找到鞋类卡片配置');
  const body = block[1];
  assert.match(body, /label: '采购'/);
  assert.match(body, /label: '验收'/);
  assert.match(body, /label: '退货'/);
  assert.doesNotMatch(body, /label: '货款'/, '货款必须拆成独立卡片，不再在鞋类里');
  assert.doesNotMatch(body, /actionColumns: 2/, '三个按钮要一行三等分（不能再是 2 列网格）');
});

test('AC-SUP-2 货款支付是独立整行卡：进站内交易流水页 + 带 permission', () => {
  const block = DOMAINS.match(/title: '货款支付',([\s\S]*?)\n          \},\n/);
  assert.ok(block, '必须能找到货款支付卡片配置');
  const body = block[1];
  assert.match(body, /href: '\/workbench\/supplier-payment\.html'/, '货款支付要进站内交易流水页');
  assert.match(body, /permission: 'purchase\.payment\.read'/, '货款支付必须挂权限');
  assert.match(body, /fullWidth: true/);
  assert.doesNotMatch(body, /PURCHASE_TRANSACTION_FORM_URL/, '货款支付卡不再直接跳表单（付款链接在每家供应商旁）');
});

test('AC-SUP-2b 货款支付独立页：原交易流水 + 每供应商「付款」→ 现行货款飞书表单', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public/workbench/supplier-payment.html'), 'utf8');
  assert.match(html, /data-view="supply-payment"/, '货款支付独立页存在且独立挂载');
  const module = fs.readFileSync(path.join(__dirname, '..', 'public/workbench/features/domains/supplierBalance.js'), 'utf8');
  assert.match(module, /class="sb-pay"/, '供应商名字旁要有付款链接');
  assert.match(module, /T\.payFormUrl/, '付款走配置的当前飞书表单 URL');
  const cfg = fs.readFileSync(path.join(__dirname, '..', 'public/workbench/config/supplierBalance.js'), 'utf8');
  assert.match(cfg, /PURCHASE_TRANSACTION_FORM_URL/, '付款链接复用货款现有飞书表单');
  assert.match(cfg, /payAction: '付款'/, '付款文案走配置');
  const standalone = fs.readFileSync(path.join(__dirname, '..', 'public/workbench/standalone.js'), 'utf8');
  assert.match(standalone, /'supply-payment': \(\) => createSupplierBalanceModule\(\)/, '独立页已注册');
  assert.match(standalone, /permissions\.includes\('purchase\.payment\.read'\)/, '独立页保留结算人权限门');
});

test('AC-SUP-2c 交易流水搬到货款支付后：旧 tab 的 DOM/CSS 死代码已删干净', () => {
  const module = fs.readFileSync(path.join(__dirname, '..', 'public/workbench/features/domains/supplierBalance.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public/workbench/features/domains/domains.css'), 'utf8');
  assert.equal(module.includes('data-sb-tab'), false, '旧交易流水 tab 的 DOM 代码应已删');
  assert.equal(module.includes('T.tabs'), false, '旧 tabs 配置引用应已删');
  assert.equal(/\.sb-tabs?[ ,{.:]/.test(css), false, '旧 sb-tab 的 CSS 死代码应已删');
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'public/workbench/config/supplierBalance.js'), 'utf8').includes('tabsLabel'), false, '旧 tabsLabel 配置应已删');
});

test('AC-SUP-3 权限矩阵：只有结算人有 purchase.payment.read', () => {
  assert.equal(canAny(['结算人'], 'purchase.payment.read'), true);
  for (const role of ['管理员', '店员', '考勤人', '']) {
    assert.equal(canAny([role], 'purchase.payment.read'), false, role + ' 不该看到货款');
  }
});

test('AC-SUP-4 渲染层按 permission 过滤（不是页面里写死角色名）', () => {
  const launch = fs.readFileSync(
    path.join(__dirname, '..', 'public/workbench/features/scan/launch.js'),
    'utf8',
  );
  assert.match(launch, /permissions\.includes\(card\.permission\)/);
});
test('AC-SUP-5 销售 tab 分组顺序：鞋类 → 配品 → 资金；首次销售/售后/钱货交割/录单修改/草稿箱', () => {
  const block = DOMAINS.slice(DOMAINS.indexOf("label: '销售'"), DOMAINS.indexOf('// ── ② 库存'));
  for (const id of ['sales-shoes', 'sales-accessory', 'sales-funds']) assert.ok(block.includes("id: '" + id + "'"), '缺分组：' + id);
  for (const title of ['鞋类', '配品', '资金']) assert.ok(block.includes("title: '" + title + "'"), '缺分组标题：' + title);
  assert.ok(block.indexOf("id: 'sales-shoes'") < block.indexOf("id: 'sales-accessory'"), '鞋类在配品前');
  assert.ok(block.indexOf("id: 'sales-accessory'") < block.indexOf("id: 'sales-funds'"), '配品在资金前');
  for (const title of ['首次销售', '售后', '钱货交割', '录单修改', '草稿箱']) assert.ok(block.includes("label: '" + title + "'") || block.includes("title: '" + title + "'"), '缺核心入口：' + title);
  assert.equal(block.includes("title: '鞋类销售'"), false, '旧鞋类销售已改名首次销售');
  assert.equal(block.includes("title: '售后单'"), false, '旧售后单已改名售后');
  assert.equal(block.includes("title: '交割单'"), false, '旧交割单已改名钱货交割');
  assert.match(block, /ariaLabel: '鞋类操作',[\s\S]*?钱货交割[\s\S]*?录单修改[\s\S]*?草稿箱/, '三按钮在同一张卡');
});
test('AC-SUP-6 供应 tab 卡顺序：鞋类 → 配品 → 货款支付（2026-12-18 改名）', () => {
  const block = DOMAINS.slice(DOMAINS.indexOf('// ── ③ 供应'), DOMAINS.indexOf('// ── ④ 配置'));
  const at = (title) => block.indexOf("title: '" + title + "'");
  assert.ok(at('鞋类') > 0 && at('配品') > 0 && at('货款支付') > 0, '三张卡都要在');
  assert.ok(at('鞋类') < at('配品'), '配品要在货款支付之前');
  assert.ok(at('配品') < at('货款支付'), '货款支付排最后');
});
