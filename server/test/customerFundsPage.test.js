'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SERVER = path.join(__dirname, '..');
const WB = path.join(SERVER, 'public/workbench');
const read = (relative) => fs.readFileSync(path.join(WB, relative), 'utf8');
const readServer = (relative) => fs.readFileSync(path.join(SERVER, relative), 'utf8');

test('分析 tab：客户往来卡片接客户资金往来模块', () => {
  const domains = read('config/domains.js');
  assert.match(domains, /title: '客户往来'/);
  assert.match(domains, /module: 'customer-funds'/);
  assert.equal(domains.includes("label: '客户留存款'"), false);
  const hub = read('features/analysis/hub.js');
  assert.match(hub, /createCustomerFundsModule/);
  assert.match(hub, /'customer-funds'/);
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
  assert.match(js, /startsWith\('INIT:'\)/, '期初余额行要能识别');
  assert.match(js, /isOpening \? '' :/, '期初余额行不显示顶部类型/状态/金额');
  assert.match(js, /needCustomer/, '只给缺失的姓名出现填写框');
  assert.match(js, /needContact/, '只给缺失的联系方式出现填写框');
  assert.match(js, /editable: false/, '已结清区域不显示客户填写区');
  assert.match(js, /cf-card-contact/, '联系方式要展示在卡片头');
  assert.equal(js.includes('cf-impact'), false, '交易顶部不再显示金额');
  assert.equal(js.includes('cf-settle'), false, '交易顶部不再显示结清状态');
  assert.match(js, /hideDetailAmount: true/, '客户往来销售明细不显示金额列');
  assert.match(js, /hideDetailStatus: true/, '客户往来销售明细不显示状态列');
  assert.match(js, /hideBalance/, '已结清卡片头不显示 0 余额');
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
  // 2026-12-09：表定义拆到 v1BitableSchemaTables.js ⇒ 这张表的映射在那里。
  assert.match(readServer('src/config/v1BitableSchemaTables.js'), /customerFunds/);
  assert.match(readServer('src/config/v1SchemaScopes.js'), /'customerFunds'/);
  assert.match(readServer('src/routes/workbench.js'), /createWorkbenchCustomerFundsRoutes/);
});
