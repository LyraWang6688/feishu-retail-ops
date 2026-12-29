'use strict';
/**
 * 2026-12-29（业务负责人）：工作台新增一级 tab「营销」（分析与配置之间），
 * 里面一张「评论助手」卡片 → 经工作台既有飞书登录闸门 302 到独立 live-assistant 提示页。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

test('营销一级 tab：位于分析之后、配置之前，并在 main.js 注册', () => {
  const tabs = read('public/workbench/config/tabs.js');
  const order = ["module: 'sales'", "module: 'purchase'", "module: 'inventory'", "module: 'analysis'", "module: 'marketing'", "module: 'product'"];
  const positions = order.map((needle) => tabs.indexOf(needle));
  for (const [i, pos] of positions.entries()) assert.ok(pos >= 0, `缺少一级 tab 配置：${order[i]}`);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, '一级 tab 顺序：销售·供应·库存·分析·营销·配置');
  assert.match(tabs, /module: 'marketing',\s*label: '营销'/);
  assert.ok(read('public/workbench/main.js').includes("['marketing', createDomainModule('marketing')]"), 'main.js 必须注册 marketing 领域模块');
});

test('营销页只配置一张「评论助手」卡片，href 来自 links.js 且前端不含 token', () => {
  const domains = read('public/workbench/config/domains.js');
  const start = domains.indexOf("id: 'marketing'");
  assert.ok(start > 0, 'domains.js 缺少 marketing 领域');
  assert.match(domains, /title: '评论助手'/);
  assert.match(domains, /href: LIVE_ASSISTANT_OPEN_PATH/);
  const links = read('public/workbench/config/links.js');
  assert.ok(links.includes("LIVE_ASSISTANT_OPEN_PATH = '/api/workbench/live-assistant/open'"));
  const frontend = domains + links + read('public/workbench/config/tabs.js');
  assert.equal(/live\/hint\?token=/i.test(frontend), false, '提示页地址/token 不得写进前端静态配置');
  assert.equal(/LIVE_VIEW_TOKEN|LIVE_INGEST_TOKEN/.test(frontend), false, 'token 环境变量不得出现在前端静态配置');
});

test('评论助手入口复用工作台既有飞书登录闸门，并由 .env 地址 302 跳转', () => {
  const route = read('src/routes/workbench.js');
  const opened = route.indexOf("router.get('/live-assistant/open'");
  const gate = route.indexOf('router.use(requireWorkbenchAccess);');
  assert.ok(opened > 0, '缺少 /live-assistant/open 路由');
  assert.ok(gate > 0 && opened > gate, '入口路由必须挂在 requireWorkbenchAccess 之后');
  assert.ok(route.includes('res.redirect(302, target)'), '入口应 302 到提示页');
  const cfg = require('../src/config/liveAssistant');
  assert.equal(cfg.getLiveAssistantHintUrl({}), '');
  assert.equal(cfg.getLiveAssistantHintUrl({ LIVE_ASSISTANT_HINT_URL: 'https://api.bamamei.online/live/hint?token=abc' }), 'https://api.bamamei.online/live/hint?token=abc');
  assert.equal(cfg.getLiveAssistantHintUrl({ LIVE_ASSISTANT_HINT_URL: 'javascript:alert(1)' }), '');
});

test('.env.example 登记 LIVE_ASSISTANT_HINT_URL（值留空，不放 token）', () => {
  const env = fs.readFileSync(path.join(ROOT, '..', '.env.example'), 'utf8');
  assert.match(env, /^LIVE_ASSISTANT_HINT_URL=$/m);
});
