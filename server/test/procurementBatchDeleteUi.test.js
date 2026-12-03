'use strict';

/**
 * ⭐ 2026-12-03：采购预览区「整批删除」的前端判据（源码级）。
 *   · 按钮只在**已报货卡**上（pending.js 的 submittedBatchHtml）；
 *   · 先确认再发请求；确认文案带批次号 + 双数；
 *   · 文案 / 端点全在 config，不在模块里写死；
 *   · 删除中禁用按钮；失败恢复可点（绝不静默）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const PUBLIC = 'public/workbench';

test('AC-PDU1 ⭐ config：端点 + 文案齐全（删除按钮 / 确认 / 成功 / 失败）', () => {
  const config = read(`${PUBLIC}/config/procurement.js`);
  assert.match(config, /remove: '\/api\/workbench\/procurement\/delete'/, '删除端点必须在 config');
  for (const key of ['deleteEnabled', 'deleteBatch', 'deleteBusy', 'deleteConfirm', 'deleteDone', 'deleteFailed', 'deleteModifyLocked']) {
    assert.ok(config.includes(`${key}:`), `config 缺 ${key}`);
  }
  assert.match(config, /deleteConfirm: '[^']*\{batchNo\}[^']*\{total\}/, '确认文案必须带批次号与双数占位');
});

test('AC-PDU2 ⭐ 按钮只画在已报货卡上（草稿区没有；恰好一处）', () => {
  const pending = read(`${PUBLIC}/features/procurement/pending.js`);
  assert.equal((pending.match(/data-pr-delete-batch/g) || []).length, 1, '删除按钮只许出现一处（已报货卡）');
  assert.match(pending, /config\.texts\.deleteBatch/, '按钮文案来自 config');
  // 草稿那块函数里不许出现删除（她只能删已报货批次，草稿用「清空」）
  const draftFn = pending.slice(pending.indexOf('const draftSupplierHtml'), pending.indexOf('const batchProductsHtml'));
  assert.equal(draftFn.includes('data-pr-delete-batch'), false, '未提交草稿区不许出现删除按钮');
});

test('AC-PDU3 🔴 先确认再发请求；带批次号与双数；失败恢复按钮（不静默）', () => {
  const ctl = read(`${PUBLIC}/features/procurement/deleteBatch.js`);
  assert.match(ctl, /window\.confirm\(/, '必须弹确认');
  assert.match(ctl, /deleteConfirm/, '确认文案来自 config');
  assert.match(ctl, /api\.removeBatch\(\{ batchNo \}\)/, '确认后才发请求');
  assert.match(ctl, /deleteModifyLocked/, '正在修改这一批时不许删');
  // ⭐ 2026-12-03 提速：删除中**禁用全部按钮 + 遮罩**，并且 busy 兜底不再发请求
  assert.match(ctl, /querySelectorAll\('\[data-pr-delete-batch\]'\)/, '删除中要禁用**所有**删除按钮（不只被点的那一个）');
  assert.match(ctl, /pr-delete-mask/, '要有遮罩');
  assert.match(ctl, /if \(busy\) return/, '遮罩之前的连点也要拦掉');
  assert.match(ctl, /setBusy\(false\)/, '成功/失败都要撤掉遮罩');
  assert.match(ctl, /submittedCtl\.load\(\)/, '成功后刷新已报货列表');
});

test('AC-PDU4 ⭐ 接线：卡片按钮 → deleteCtl；api 走 config 端点', () => {
  const index = read(`${PUBLIC}/features/procurement/index.js`);
  const api = read(`${PUBLIC}/features/procurement/api.js`);
  assert.match(index, /createDeleteController/, '入口要创建删除控制器');
  assert.match(index, /host, config, api: remote/, '控制器要拿到 host（遮罩挂在页面上）');
  assert.match(index, /data-pr-delete-batch/, '入口要接住删除按钮');
  assert.match(index, /deleteCtl\.remove\(deleteButton\)/, '点击交给删除控制器');
  assert.match(api, /config\.endpoints\.remove/, 'api 必须走 config 的端点');
  assert.match(api, /removeBatch/, 'api 暴露 removeBatch');
});

test('AC-PDU5 ⭐ 颜色只用 tokens（删除用 danger 语义色）', () => {
  const css = read(`${PUBLIC}/procurement.css`);
  assert.match(css, /\.pr-pending-delete/);
  assert.match(css, /\.pr-delete-mask/, '遮罩样式要在');
  assert.match(css, /var\(--danger\)/);
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css.split('.pr-pending-delete')[1] || ''), false, '删除按钮样式不许写 hex');
});
