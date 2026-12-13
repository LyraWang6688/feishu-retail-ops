'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compileFilter, isMirrorFilterError } = require('../src/services/mirror/filter');

const DAY = 86400000;

test('AC-MIR-12 筛选公式：等值/不等/包含/OR', () => {
  assert.equal(compileFilter('CurrentValue.[单号]="A"')({ 单号: 'A' }), true);
  assert.equal(compileFilter('CurrentValue.[单号]="A"')({ 单号: 'B' }), false);
  assert.equal(compileFilter('CurrentValue.[单号]!="A"')({ 单号: 'B' }), true);
  assert.equal(compileFilter('CurrentValue.[备注].contains("加急")')({ 备注: '客户加急' }), true);
  assert.equal(compileFilter('OR(CurrentValue.[A]="1",CurrentValue.[B]="2")')({ A: 'x', B: '2' }), true);
  assert.equal(compileFilter('OR(CurrentValue.[A]="1",CurrentValue.[B]="2")')({ A: 'x', B: 'y' }), false);
});

test('AC-MIR-13 日期区间：TODAY±N 按上海日边界，数字字段按毫秒', () => {
  const range = compileFilter('AND(CurrentValue.[录单日]>=TODAY()-2,CurrentValue.[录单日]<TODAY()+1)');
  assert.equal(range({ 录单日: Date.now() }), true, '今天在区间内');
  assert.equal(range({ 录单日: Date.now() - 1 * DAY }), true, '昨天在区间内');
  assert.equal(range({ 录单日: Date.now() - 5 * DAY }), false, '5 天前不在区间内');
  assert.equal(compileFilter('CurrentValue.[金额]>100')({ 金额: 101 }), true);
  assert.equal(compileFilter('CurrentValue.[金额]>=100')({ 金额: 100 }), true);
});

test('AC-MIR-14 不认识的公式 ⇒ 抛 MirrorFilterError（调用方回退飞书）', () => {
  for (const expression of ['SEARCH(CurrentValue.[备注],"x")', 'CurrentValue.[A].foo("x")', 'AND(']) {
    assert.throws(() => compileFilter(expression), (error) => isMirrorFilterError(error), expression);
  }
});