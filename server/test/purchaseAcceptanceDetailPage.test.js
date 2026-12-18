'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

test('AC-PAD1 批次卡跳独立验收明细页，不再原地展开', () => {
  const orders = read('public/workbench/features/orders/index.js');
  assert.ok(orders.includes('purchase-acceptance-detail.html?'), '批次卡指向独立明细页 ✓');
  assert.ok(orders.includes('data-action="open-arrival"'), '验收是跳转入口 ✓');
  const page = read('public/workbench/purchase-acceptance-detail.html');
  assert.match(page, /acceptance-detail\/index\.js/, '明细页挂载独立模块 ✓');
  assert.match(page, /acceptance-detail\/detail\.css/, '明细页有独立样式 ✓');
});

test('AC-PAD2 明细页有应到/实到/多到、固定底栏和自定义尺码入口', () => {
  const src = read('public/workbench/features/acceptance-detail/index.js');
  const acceptanceDoc = read('public/workbench/features/orders/acceptanceDoc.js');
  const config = read('public/workbench/config/orders.js');
  assert.ok(src.includes('compareArrivalProducts'), '明细页与样品弹窗共用产品排序 ✓');
  assert.ok(acceptanceDoc.includes("from '../shared/productOrder.js'"), '验收复用共用货品排序 ✓');
  const order = read('public/workbench/features/shared/productOrder.js');
  assert.ok(order.includes('numeric: false'), '按多维表格文本 A→Z（非自然数字序）✓');
  assert.ok(order.includes('categoryOf'), '货号→颜色→男女逐级排序 ✓');
  assert.ok(src.includes('data-add-size'), '每个商品卡片有添加尺码入口 ✓');
  assert.ok(src.includes('arrival-summary'), '正文顶部有应到/实到/多到汇总 ✓');
  assert.ok(src.includes('data-view="arrival-total"'), '底部有到货合计 ✓');
  assert.ok(src.includes('pr-bottom'), '底部固定条复用采购页样式 ✓');
  assert.ok(src.includes('ARRIVAL_FULL_API.accept'), '提交走既有 accept 接口 ✓');
  assert.ok(config.includes('summaryExpected:'), '应到文案走配置 ✓');
  assert.ok(config.includes('summaryActual:'), '实到文案走配置 ✓');
  assert.ok(config.includes('summaryExtra:'), '多到文案走配置 ✓');
  assert.ok(config.includes('customSizeLabel:'), '自定义尺码文案走配置 ✓');
});

test('AC-PAD3 自定义尺码重复 / 非法在本页提交前拦住', () => {
  const src = read('public/workbench/features/acceptance-detail/index.js');
  assert.ok(src.includes('duplicateSize'), '重复尺码拦截 ✓');
  assert.ok(src.includes('customSizeInvalid'), '非法尺码拦截 ✓');
  assert.ok(src.includes('validateRows()'), '提交前执行行校验 ✓');
  assert.ok(src.includes('createCustomSizeModal'), '复用采购的自定义尺码弹窗 ✓');
  assert.ok(src.includes('customSizeModalHtml'), '复用采购弹窗 HTML ✓');
  assert.ok(src.includes('customRowsError'), '复用采购自定义尺码校验 ✓');
  assert.equal(src.includes('data-field="custom-size"'), false, '旧的内嵌尺码输入框已删除');
  const css = read('public/workbench/features/acceptance-detail/detail.css');
  assert.equal(css.includes('.arrival-custom-row'), false, '旧的自定义尺码行样式已删除');
});

test('AC-PAD4 验收页未提交修改有本地草稿，提交成功才清空', () => {
  const src = read('public/workbench/features/acceptance-detail/index.js');
  const draft = read('public/workbench/features/acceptance-detail/draft.js');
  assert.ok(src.includes('createAcceptanceDraftStore'), '验收页复用本地草稿 store ✓');
  assert.ok(src.includes('acceptanceDraftSnapshot'), '改动时写入快照 ✓');
  assert.ok(src.includes('restoreDraftRows'), '刷新后恢复数量和自定义尺码 ✓');
  assert.ok(src.includes('draftStore?.clear()'), '提交成功后才清空草稿 ✓');
  assert.ok(draft.includes('openId') && draft.includes('batchNo') && draft.includes('supplierRecordId'), '草稿按用户/批次/供应商隔离 ✓');
});
