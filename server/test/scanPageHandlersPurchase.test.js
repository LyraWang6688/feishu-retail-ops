'use strict';

/**
 * ⭐ 深拆 P0：采购退货分支搬进 `routes/scanPage/handlers/purchase.js`（只搬不改）。
 * ⚠️ 2026-12-02：单货品「补货」分支（`handleReplenish`）已随补货扫码链退场删除 ——
 *   本文件同时**反向钉住**它不许被塞回来（写库口子只留工作台采购页那一条）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const handlers = require('../src/routes/scanPage/handlers/purchase');

test('handler 只导出采购退货提交分支（补货已退场）', () => {
  assert.equal(typeof handlers.handlePurchaseReturn, 'function');
  assert.equal(handlers.handleReplenish, undefined, '补货写库分支已删除（塞回即红）');
});

test('路由只做分派：分支体已搬走；补货那条分派**不许**回来', () => {
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'scanPage', 'index.js'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'scanPage', 'actionRoutes.js'), 'utf8');
  assert.match(index, /require\('\.\/handlers\/purchase'\)/);
  assert.match(index, /return handlePurchaseReturnOf\(\{/);
  // 🔴 反向哨兵：补货的 action 分派 / handler 接线一个都不许回来
  assert.equal(index.includes('return handleReplenishOf({'), false, '补货分派已删除（塞回即红）');
  assert.equal(/action === actions\.replenish/.test(index), false, '补货 action 分支已删除（塞回即红）');
  const file = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'scanPage', 'handlers', 'purchase.js'), 'utf8');
  for (const marker of ['parseReturnEntries', 'purchaseEntryViolation',
    'schedulePurchaseWrite', 'submitMultiItemOrder', 'redirectWithSubmitToast']) {
    assert.ok(file.includes(marker), `handler 里必须能看到原分支用的 ${marker}`);
  }
  assert.match(file, /const \{ [^}]+ \} = ctx;/, 'handler 必须用显式 ctx（不再读路由闭包）');
});
