'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('AC-ICR1 清零成功 ⇒ 等任务成功后统一回工作台并带 ?toast=（不再留在原页刷新）', () => {
  const page = read('public/workbench/features/inventory/adjustment.js');
  const start = page.indexOf('async function clearAll');
  const end = page.indexOf('async function printSaved', start);
  const body = page.slice(start, end);
  assert.match(body, /waitForAsyncJob\(jobId, \{ timeoutMs: 300000 \}\)/);
  assert.match(body, /window\.location\.assign\(`\/workbench\/\?toast=\$\{encodeURIComponent\(/);
  assert.match(body, /clearDelistDone/);
  assert.match(body, /clearedToast/);
  assert.equal(body.includes('loadSingleRows'), false, '成功后不再留在原页刷新');
  assert.equal(body.includes('renderSingle'), false, '成功后不再重绘当前页');
  assert.equal((body.match(/showToast\(/g) || []).length, 1, '只保留提交中提示；成功回执由工作台 ?toast= 统一显示');
});

test('AC-ICR2 resetPage 换全新 host 节点 ⇒ 丢弃旧模块 click 监听，防止一次点击多次 POST', () => {
  const domains = read('public/workbench/features/domains/index.js');
  const start = domains.indexOf('function resetPage');
  const end = domains.indexOf('function activate', start);
  const body = domains.slice(start, end);
  assert.match(body, /host\.cloneNode\(false\)/, '必须克隆一个新节点');
  assert.match(body, /host\.replaceWith\(freshHost\)/, '必须替换掉旧节点');
  assert.equal(/host\.innerHTML\s*=\s*''/.test(body), false, '不能只清 innerHTML 留下旧监听');
});
