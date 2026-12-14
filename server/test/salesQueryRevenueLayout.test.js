'use strict';

/**
 * 公式行排版判据（2026-12-10）：
 *   销售分析「营业净额 = 营业总额 − 退款」与库存分析「期间净增 = 入库 − 出库」
 *   共用 base.css 的 .formula-*（改一处两边同时生效）。
 *
 * 事故背景：金额位数变多时，三等分列 + 数字不换行 ⇒ 数字溢出格子、把 = / − 盖住。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const BASE = fs.readFileSync(
  path.join(__dirname, '..', 'public/workbench/styles/base.css'),
  'utf8',
);

test('AC-REV-1 公式行：列间距 ≥8px、操作符列有 10px 最小宽度', () => {
  const row = BASE.match(/\.formula-row \{([^}]*)\}/);
  assert.ok(row, 'base.css 必须有 .formula-row');
  const body = row[1];
  assert.match(body, /column-gap:\s*8px/, '列间距必须是 8px');
  assert.equal((body.match(/minmax\(10px,auto\)/g) || []).length, 2, '= 和 − 两个操作符列都要有 10px 最小宽度');
});

test('AC-REV-2 公式数字：clamp 且下限 16px（窄屏缩字，不溢出）', () => {
  const amount = BASE.match(/\.formula-amounts b \{([^}]*)\}/);
  assert.ok(amount, 'base.css 必须有 .formula-amounts b');
  assert.match(amount[1], /font-size:\s*clamp\(16px,\s*4\.6vw,\s*24px\)/);
});

test('AC-REV-3 极窄屏（<360px）：按内容宽度排 + 允许横向滚动', () => {
  const media = BASE.match(/@media \(max-width:360px\) \{([\s\S]*?)\n\}/);
  assert.ok(media, '必须有 <360px 的媒体查询');
  assert.match(media[1], /grid-template-columns:max-content/);
  assert.match(media[1], /justify-content:space-between/);
});

test('AC-REV-4 销售分析改两层（净额主数字 + 小字等式），库存分析继续用共用公式类', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', 'public/workbench', rel), 'utf8');
  const sales = read('features/sales-query/index.js');
  assert.match(sales, /sq-revenue-net-value/, '净额要有独立主数字');
  assert.match(sales, /sq-revenue-equation/, '等式放第二行小字');
  assert.doesNotMatch(sales, /formula-row formula-amounts/, '销售分析不再用三等分公式列');
  assert.match(read('features/inventory/overview.js'), /formula-row formula-amounts/, '库存分析继续用共用类');
  assert.match(BASE, /\.formula-amounts b\.is-negative \{[^}]*var\(--primary\)/);
});
