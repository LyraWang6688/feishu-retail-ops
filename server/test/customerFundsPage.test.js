'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SERVER = path.join(__dirname, '..');
const WB = path.join(SERVER, 'public/workbench');
const read = (relative) => fs.readFileSync(path.join(WB, relative), 'utf8');
const readServer = (relative) => fs.readFileSync(path.join(SERVER, relative), 'utf8');

test('销售 tab：客户往来替换占位页，页面模块读取客户资金往来', () => {
  const domains = read('config/domains.js');
  assert.match(domains, /label: '客户往来'/);
  assert.match(domains, /id: 'sales-customer-money'[\s\S]*?kind: 'customer-funds'/);
  assert.equal(domains.includes("label: '客户留存款'"), false);
  const index = read('features/domains/index.js');
  assert.match(index, /createCustomerFundsModule/);
  assert.match(index, /page\.kind === 'customer-funds'/);
});

test('客户往来页面：汇总 / 客户姓名编辑 / 筛选 / 明细', () => {
  const js = read('features/domains/customerFunds.js');
  const cfg = read('config/customerFunds.js');
  for (const marker of ['data-cf-summary', 'data-cf-customer', 'data-cf-contact', 'data-cf-filter', 'data-cf-save', 'data-cf-list', 'data-cf-section', 'data-cf-bucket', 'salesOrderCardHtml']) {
    assert.ok(js.includes(marker), '页面缺少 ' + marker);
  }
  assert.match(js, /api\.post\(A\.customer/);
  assert.match(js, /submitKey/);
  assert.match(js, /redirect_url/);
  assert.match(cfg, /customer: \(recordId\)/);
  assert.match(cfg, /客户未付款/);
  assert.match(cfg, /客户留存款/);
});

test('S交易明细同步已接线，联系方式字段已映射', () => {
  assert.match(readServer('src/routes/larkEvents.js'), /customerFundsSyncOf/);
  assert.match(readServer('src/routes/larkEvents.js'), /createCustomerFundsSyncService/);
  assert.match(readServer('src/config/customerFunds.js'), /contact: '联系方式'/);
});

test('客户资金往来表配置与 schema 挂钩', () => {
  assert.match(readServer('src/config/v1BitableSchema.js'), /customerFunds/);
  assert.match(readServer('src/config/v1SchemaScopes.js'), /'customerFunds'/);
  assert.match(readServer('src/routes/workbench.js'), /createWorkbenchCustomerFundsRoutes/);
});
