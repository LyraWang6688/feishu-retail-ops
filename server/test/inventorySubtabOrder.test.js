'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const domains = fs.readFileSync(path.join(ROOT, 'public/workbench/config/domains.js'), 'utf8');

test('库存：直接是库存调整模块，不再有手工调整 / 库存分析子 tab', () => {
  const block = domains.slice(domains.indexOf("id: 'inventory'"), domains.indexOf('// ── ③ 供应'));
  assert.ok(block.includes("id: 'inventory-adjust'"));
  assert.ok(block.includes("kind: 'inventory-adjustment'"));
  assert.equal(block.includes("kind: 'inventory-ledger'"), false, '库存分析已移到分析 Tab');
  assert.equal(block.includes('全仓查询'), false, '库存子 tab 不许再出现全仓查询');
  const analysis = domains.slice(domains.indexOf("id: 'analysis'"), domains.indexOf('\n];'));
  assert.ok(analysis.includes("module: 'inventory-ledger'"), '分析 Tab 要有库存分析卡');
});

test('全仓查询链路文件已删除', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'public/workbench/config/query.js')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'public/workbench/features/query/index.js')), false);
});
