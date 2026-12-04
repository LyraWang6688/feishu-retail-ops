'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', 'public', 'workbench');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('AC-PF3 货品资料有「产品特点配置」卡片，点击打开三个维度', () => {
  const profile = read('features/domains/productProfile.js');
  assert.match(profile, /data-domain-action="product-feature-config"/);
  assert.match(profile, /T\.featureTitle/);
  const action = read('features/domains/dataConfigAction.js');
  assert.ok(action.includes('data-domain-action="product-feature-config"'));
  assert.ok(action.includes('openProductFeatureConfig(host)'));
  const page = read('features/domains/productFeatureConfig.js');
  assert.ok(page.includes('data-feature-key'));
  assert.ok(page.includes('data-feature-input'));
  assert.ok(page.includes('data-feature-add'));
  assert.ok(page.includes('item.tag.trim().toLowerCase() === value.trim().toLowerCase()'), '前端先做重复校验');
  assert.ok(page.includes('PRODUCT_FEATURES_API.add'), '新增走接口');
  assert.ok(page.includes("cards.classList.add('hidden')"), '打开配置时隐藏入口卡片');
  assert.ok(page.includes('data-feature-tab'), '三个维度用 tab 切换');
  assert.ok(page.includes('activeKey'), '只渲染当前 tab');
  assert.equal(page.includes('pf-section-head'), false, 'tab 已有维度标题/条数，section 内不重复');
  assert.ok(page.indexOf('data-feature-add') < page.indexOf('pf-list'), '新增输入在标签列表之前');
  assert.ok(page.includes('PRODUCT_FEATURES_API.update'), '修改走接口');
  assert.ok(page.includes('PRODUCT_FEATURES_API.remove'), '删除走接口');
  assert.ok(page.includes('item.usage'), '展示使用次数');
  assert.ok(page.includes('data-feature-edit'), '行内修改');
  assert.ok(page.includes('data-feature-delete-confirm'), '删除确认');
});

test('AC-PF4 新增/修改/删除成功都只显示服务端统一回执（#1205 / 2026-11-25）', () => {
  const page = read('features/domains/productFeatureConfig.js');
  const texts = read('config/productFeatures.js');
  assert.match(texts, /submitted: '已提交，后台处理中'/, '服务端 toast 缺失时的兜底文案');
  assert.match(page, /import \{[^}]*showToast[^}]*\} from '\.\.\/shared\/toast\.js'/, '复用统一 toast（不新写一套）');
  assert.ok(page.includes("showToast(String(result?.toast || '').trim() || T.submitted)"), '只认服务端统一回执');
  assert.equal(page.includes('T.addedToast'), false, '不再额外弹本地「已添加」');
  assert.equal(page.includes('T.updatedToast'), false, '不再额外弹本地「已修改」');
  assert.equal(page.includes('T.removedToast'), false, '不再额外弹本地「已删除」');
  assert.ok(page.includes('T.saving'), '保存中有 loading');
  assert.ok(page.includes('T.removing'), '删除中有 loading');
});
