'use strict';

/** 库存 → 手工调整（2026-11-11 前端替换）：两张入口卡 + 直接扫一扫。 */
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const PAGE = path.join(__dirname, '../public/workbench/features/inventory/adjustment.js');
const CONFIG = path.join(__dirname, '../public/workbench/config/inventoryAdjustment.js');
const source = () => fs.readFileSync(PAGE, 'utf8');
const configSource = () => fs.readFileSync(CONFIG, 'utf8');

test('AC-IA1 三张入口卡由配置驱动：单双调整 / 当季调整 / 批量状态调整', () => {
  const cfg = configSource();
  assert.deepEqual([...cfg.matchAll(/id: '([^']+)', icon: '([^']+)', label: '([^']+)'/g)].map(([, id, , label]) => ({ id, label })),
    [{ id: 'single', label: '单双调整' }, { id: 'season', label: '当季调整' }, { id: 'batch', label: '批量状态调整' }]);
  assert.ok(source().includes('INVENTORY_MANUAL_CARDS.map'), '页面必须按配置渲染入口卡');
});

test('AC-IA2 单双调整直接是扫码 / 输入货号双按钮卡', () => {
  const html = source();
  assert.match(html, /entry-card--actions entry-card--wide/, '单双调整必须是整行双按钮卡');
  assert.match(html, /data-single-action="scan"/, '扫码入口');
  assert.match(html, /data-single-action="input"/, '输入货号入口');
  assert.ok(html.includes('[data-manual="season"], [data-manual="batch"]'), '委托选择器只接当季 / 批量卡');
  assert.ok(html.includes("scanCodeRaw('inventory')"), '扫码仍走原库存扫一扫');
  assert.ok(html.includes('data-single-search'), '输入货号搜索框');
  assert.ok(html.includes('data-pick-product'), '搜索后用户选择编号');
  assert.match(configSource(), /productSearchApi: '\/api\/workbench\/products\/search'/);
});

test('AC-IA3 批量状态调整只保留状态调整，当季走扫码新页', () => {
  const html = source();
  assert.equal(html.includes('data-action="season-set"'), false, '旧当季/库存入口必须删除');
  assert.ok(html.includes('data-fix='), '异常编号必须有调整按钮');
  assert.match(html, /data-manual="\$\{card\.id\}"/, '入口卡由配置渲染');
  assert.ok(html.includes('data-save'), '单双页有保存按钮');
  assert.ok(html.includes('manual-season'), '当季调整独立区域');
  assert.ok(html.includes('/print-intent'), '保存后可打印（#1210：后端打印意图）');
});

test('AC-IA7 单双调整有显式「清零库存」入口 + 二次确认', () => {
  const html = source();
  assert.ok(html.includes('data-clear-stock'), '有清零按钮');
  assert.ok(html.includes('data-view="clear-modal"'), '有二次确认弹层');
  assert.ok(html.includes('data-clear-confirm'), '有确认按钮');
  assert.ok(html.includes('clearAll: true'), '提交时显式带 clearAll');
  assert.ok(html.includes('clearConfirmBody'), '确认文案从 config 取');
  assert.ok(html.includes('data-view="clear-delist-modal"'), '清零后有下架确认');
  assert.ok(html.includes('data-clear-delist-confirm'), '下架确认按钮存在');
  assert.ok(html.includes('delistProductIds'), '下架意图随清零请求提交');
});

test('AC-IA10 搜索货号复用货品上新的缺失信息：同一个接口 + 同一份 issue helper', () => {
  const src = source();
  assert.ok(src.includes('productIssueChipsOf'), '复用共享的缺失信息 helper');
  assert.ok(src.includes('pp-issues') && src.includes('pp-issue'), '缺失信息用同一套样式');
  assert.match(configSource(), /productSearchApi: '\/api\/workbench\/products\/search'/,
    '仍然是货品上新同一个搜索接口');
  const profile = fs.readFileSync(path.join(__dirname, '../public/workbench/features/domains/productProfile.js'), 'utf8');
  assert.ok(profile.includes('productIssueChipsOf'), '货品资料页也走同一份 helper');
});

test('AC-IA6 扫码当季：等后台 job 成功再清空', () => {
  const season = fs.readFileSync(path.join(__dirname, '../public/workbench/features/inventory/seasonAdjustment.js'), 'utf8');
  assert.ok(season.includes('/api/workbench/inventory/adjustments/season-scan'));
  assert.ok(season.includes('waitForAsyncJob(jobId)'), '必须等后台 job 成功');
  assert.ok(season.includes('seasonSubmitting'));
  const cfg = configSource();
  assert.match(cfg, /seasonSubmitting: /);
  assert.match(cfg, /seasonSubmitSuccess: /);
});

test('AC-IA4 批量状态调整：不再读品类，直接读库存', () => {
  const src = source();
  assert.equal(src.includes('categoriesPromise'), false, '批量状态调整不再读品类');
  assert.ok(src.includes("showToast(INVENTORY_MANUAL_TEXTS.batchLoading, { sticky: true })"), '点击后立即提示读取中');
  assert.match(configSource(), /batchLoading: '正在读取库存…'/, '提示文案在配置里');
});


test('AC-IA5 状态调整与当季调整独立：不看品类/当季，显示所有不满足一样品+其余门盒的编号', () => {
  const html = source();
  assert.equal(html.includes('selectedCategory'), false, '状态调整不再按品类过滤');
  assert.ok(html.includes("issueKey === 'empty'"), '状态为空也要报');
  assert.ok(html.includes("issueKey === 'missing'"), '没有样品要报');
  assert.ok(html.includes("issueKey === 'extra'"), '样品大于一双要报');
  assert.equal(html.includes('① 当季调整'), false, '板块标题不再带编号');
  assert.equal(html.includes('② 状态调整'), false, '板块标题不再带编号');
});


test('AC-IA6 状态调整按问题分组，可按问题筛选，货号之间有分割线', () => {
  const html = source();
  assert.ok(html.includes('data-field="status-filter"'), '问题类型筛选');
  assert.ok(html.includes('data-issue="' + '${escapeHtml(group.key)}' + '"'), '按问题分组');
  assert.ok(html.includes('violation-group-title'), '分组标题');
  assert.ok(html.includes('data-fix='), '每条货号仍有调整按钮');
  const css = fs.readFileSync(path.join(__dirname, '../public/workbench/features/domains/domains.css'), 'utf8');
  assert.match(css, /\.violation-list \.violation-card \+ \.violation-card/, '货号之间有分割线');
  const cfg = configSource();
  for (const key of ['statusFilterAll', 'statusIssueExtraGroup', 'statusIssueEmpty', 'statusIssueMissing', 'statusGroupCount']) {
    assert.ok(cfg.includes(`${key}:`), `配置缺少 ${key}`);
  }
});


test('AC-IA7 添加尺码后保留新行；删除行也不重置编辑器', () => {
  const src = source();
  assert.match(src, /state\.editorRows\.push\(\{ size: '', state: '门盒', quantity: 1 \}\);\s*renderEditor\(\);/, '添加尺码必须只重绘编辑器，不能重新从库存重建');
  assert.ok(src.includes('state.editorRows.splice(Number(btn.dataset.remove), 1);') && src.includes('      renderEditor();'), '删除后也只重绘编辑器');
  assert.ok(src.includes('function renderEditor()'), '有独立编辑器渲染函数');
  assert.ok(src.includes('state.editorRows = productRows(productId).map'), '只有进入单双调整时才从库存初始化');
});


test('AC-IA9 无库存货品也能进单双调整：显示添加尺码，不再报不能调整', () => {
  const src = source();
  assert.equal(src.includes('这个编号没有实时库存，不能调整'), false);
  assert.match(src, /function fitRowsForProduct\(productId\) \{\s*\/\/ 无库存也要进编辑器[\s\S]*?renderSingle\(productId\);/);
  assert.match(src, /data-add-size/, '无库存时仍有添加尺码按钮');
  assert.match(src, /这个编号暂时没有实时库存/, '空行提示保留');
});
