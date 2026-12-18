'use strict';

/** 配置 → 货品资料 的页面结构与动作（2026-12-04：配置审计已删除）。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..', '..');
const loadPages = async () => {
  const domains = await import(pathToFileURL(path.join(ROOT, 'server/public/workbench/config/domains.js')).href);
  return domains.domainById('product').pages;
};

test('货品页：货品资料第一页；配置审计已删除，货品信息三个动作 + 四张配置卡', async () => {
  const pages = await loadPages();
  const labels = pages.findIndex((page) => page.id === 'product-labels');
  const profile = pages.findIndex((page) => page.id === 'product-new');
  assert.ok(labels >= 0, '标签打印页仍在');
  assert.equal(profile, 0, '货品资料是配置下第一页');
  assert.equal(pages[profile].label, '货品资料');
  assert.equal(pages[profile].kind, 'product-profile');
  assert.equal(pages.some((page) => page.id === 'product-info-config'), false, '配置审计子页已删除');
  assert.equal(pages.some((page) => page.label === '配置审计'), false, '配置审计文案已删除');

  const source = fs.readFileSync(path.join(ROOT, 'server/public/workbench/features/domains/productProfile.js'), 'utf8');
  assert.match(source, /entry-card--wide/, '货品信息必须是整行宽卡');
  for (const marker of ['data-pp-view="new"', 'data-pp-view="complete"', 'data-pp-view="delisted"']) {
    assert.ok(source.includes(marker), `货品信息宽卡缺少动作：${marker}`);
  }
  assert.ok(source.includes('entry-card-actions--two'), '货品信息是 2×2 网格 ✓');
  const infoStart = source.indexOf('data-pp-info');
  const infoEnd = source.indexOf('data-pp-view="accessory"', infoStart);
  const infoBlock = source.slice(infoStart, infoEnd);
  const actionOrder = [...infoBlock.matchAll(/data-pp-view="(new|delisted|complete)"|queryActionShort/g)].map((m) => m[1] || 'query');
  assert.deepEqual(actionOrder, ['new', 'delisted', 'complete', 'query'], '第一行上新/下架，第二行完善/查询 ✓');
  assert.ok(infoBlock.includes('<a class="entry-card-action" href="${esc(T.queryUrl)}" target="_blank" rel="noopener">'), '查询是新窗口外链按钮 ✓');
  assert.ok(source.includes('T.queryUrl'), '查询链接走配置 ✓');
  for (const action of ['sample-image-sync', 'voucher-catalog-sync', 'product-feature-config']) {
    assert.ok(source.includes(`data-domain-action="${action}"`), `货品资料缺少动作：${action}`);
  }

  const personnel = pages.find((page) => page.id === 'product-personnel');
  assert.ok(personnel, '人员管理新子 tab 存在');
  assert.equal(personnel.label, '人员管理');
  assert.equal(personnel.kind, 'action-cards');
  assert.deepEqual(personnel.cards.map((card) => card.action), ['staff-attendance', 'salary-settlement']);
});

test('配置页：「消息通知」子 tab 在最右边（2026-12-13 已接站内通知）', async () => {
  const pages = await loadPages();
  const last = pages[pages.length - 1];
  assert.equal(last.id, 'product-notifications');
  assert.equal(last.label, '消息通知');
  assert.equal(last.kind, 'notifications', '占位已替换成站内通知页');
});
