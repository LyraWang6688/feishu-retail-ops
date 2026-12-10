'use strict';

/**
 * 销售分析「营业净额 = 营业总额 − 退款」的排版判据（2026-12-10）。
 *
 * 事故：金额位数变多（¥12,003.9 = ¥12,381.9 − ¥378）时，三等分列 + 数字不换行
 * ⇒ 数字溢出格子、把中间的 = / − 盖住，看起来"没有间距"。
 *
 * 判据（少一条就红）：
 * 1) 列间距 ≥ 8px；
 * 2) 两个操作符列都有最小宽度 10px；
 * 3) 金额字号用 clamp 且下限 16px（窄屏缩字，而不是溢出）；
 * 4) <360px 有横向滚动分支（按内容宽度排，不再缩字）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(
  path.join(__dirname, '..', 'public/workbench/features/sales-query/sales-query.css'),
  'utf8',
);

test('AC-SQ-REV-1 金额行：列间距 ≥8px、操作符列有 10px 最小宽度', () => {
  const row = CSS.match(/\.sq-revenue-formula-labels, \.sq-revenue-formula-amounts \{([^}]*)\}/);
  assert.ok(row, '必须能找到金额行规则');
  const body = row[1];
  assert.match(body, /column-gap:\s*8px/, '列间距必须是 8px');
  assert.equal((body.match(/minmax\(10px,auto\)/g) || []).length, 2, '= 和 − 两个操作符列都要有 10px 最小宽度');
});

test('AC-SQ-REV-2 金额字号：clamp 且下限 16px（窄屏缩字，不溢出）', () => {
  const amount = CSS.match(/\.sq-revenue-formula-amounts b \{([^}]*)\}/);
  assert.ok(amount, '必须能找到金额字号规则');
  assert.match(amount[1], /font-size:\s*clamp\(16px,\s*4\.6vw,\s*24px\)/, '字号必须是 clamp(16px, 4.6vw, 24px)');
  assert.doesNotMatch(amount[1], /font-size:\s*24px/, '不能再写死 24px');
});

test('AC-SQ-REV-3 极窄屏（<360px）：按内容宽度排 + 允许横向滚动', () => {
  const media = CSS.match(/@media \(max-width:360px\) \{([\s\S]*?)\n\}/);
  assert.ok(media, '必须有 <360px 的媒体查询');
  assert.match(media[1], /grid-template-columns:max-content/, '极窄屏按内容宽度排，不再平分');
  assert.match(media[1], /justify-content:space-between/);
});
