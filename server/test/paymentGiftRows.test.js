'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderSalePaymentStepPage } = require('../src/views/scanPageRenderer');
const { SCAN_PAGE } = require('../src/config/scanPage');
const { SCAN_WRITE } = require('../src/config/scanWrite');

const write = {
  texts: SCAN_WRITE.texts,
  fields: SCAN_WRITE.fields,
  actions: SCAN_WRITE.actions,
  paymentMethods: ['微信扫码'],
  defaultPaymentMethod: '微信扫码',
  paymentRowCount: 1,
  draft: { lines: [] },
};

test('AC-GF3 资金页赠品：默认零行、添加按钮、隐藏 gift 字段', () => {
  const html = renderSalePaymentStepPage({
    write, orderNo: 'XSD-TEST', config: SCAN_PAGE, postAction: '/pay', totalAmountText: '300',
  });
  assert.match(html, /data-gift-section/);
  assert.match(html, /data-gift-add/);
  assert.match(html, /data-gift-rows/);
  assert.match(html, /data-gift-template/);
  assert.match(html, /data-gift-value/);
  assert.match(html, new RegExp(`name="${SCAN_WRITE.fields.gift}"`), '仍提交既有 gift 字段');
  assert.match(html, /data-gift-placeholder="请选择赠品"/);
  assert.match(html, /data-gift-required="请选择具体赠品，或点「删除」删掉空行"/);
  assert.equal(html.includes('还没有赠品'), false, '空提示删除');
  assert.match(html, /gift-head__label/);
  assert.match(html, /添加赠品/);
  assert.match(html, /data-view="gift-rows"/);
  // 模板里只有一份赠品行；页面容器默认不渲染任何赠品行
  const beforeTemplate = html.slice(0, html.indexOf('data-gift-template'));
  assert.equal(/data-gift-row(?![s-])/.test(beforeTemplate), false, '初始没有默认赠品行');
  assert.match(html, /form-row--gift-row \.btn \{[^}]*width: var\(--control-height\)/, '删除按钮固定方形宽度，不能继承 .btn 的 width:100%');
  assert.match(html, /\[data-accessory-quantity\][\s\S]*?flex: 0 0 15%/, '配品数量占 15%');
  assert.match(html, /\[data-accessory-amount\][\s\S]*?flex: 0 0 30%/, '配品金额占 30%');
  assert.match(html, /\[data-gift-quantity\][\s\S]*?flex: 0 0 15%/, '赠品数量占 15%');
});

test('AC-GF4 赠品候选接口路径/序列化规则钉在源码里', () => {
  const script = fs.readFileSync(path.join(__dirname, '../src/views/scanPage/script.js'), 'utf8');
  assert.match(script, /\/api\/workbench\/accessories\/gifts/);
  assert.match(script, /parts\.push\(name \+ '×' \+ n\)/);
  assert.match(script, /value\.value = parts\.join\('、'\)/);
  assert.match(script, /qty\.value = String\(initialQty \|\| 1\)/);
});


test('AC-GF5 赠品行一行 + 付款行可删除', () => {
  const html = renderSalePaymentStepPage({
    write: {
      ...write,
      paymentRows: [
        { method: '微信扫码', amount: '100' },
        { method: '微信扫码', amount: '160' },
      ],
    },
    orderNo: 'XSD-TEST', config: SCAN_PAGE, postAction: '/pay', totalAmountText: '260',
  });
  assert.match(html, /class="gift-head"/);
  assert.match(html, /gift-head__label/);
  assert.match(html, /gift-head__add/);
  assert.equal(html.includes('data-gift-empty'), false, '空提示元素删除');
  assert.match(html, /data-payment-row/);
  assert.match(html, /data-payment-remove/);
  assert.match(html, /payment-row__remove/);
  assert.match(html, /data-payment-remove/);
  const script = fs.readFileSync(path.join(__dirname, '../src/views/scanPage/script.js'), 'utf8');
  assert.match(script, /event\.target\.closest\('\[data-payment-remove\]'\)/);
});

test('AC-GF6 未选具体赠品 ⇒ 提交前拦截、提示配置文案、聚焦空下拉；占位项不写进赠品文本', () => {
  const script = fs.readFileSync(path.join(__dirname, '../src/views/scanPage/script.js'), 'utf8');
  assert.match(script, /if \(recordId && name\) parts\.push\(name \+ '×' \+ n\)/, '只有已选具体赠品（recordId 非空）才拼进 gift 文本');
  assert.equal(script.includes('if (name) parts.push'), false, '占位项（recordId 为空）不能再写进赠品说明');
  assert.match(script, /document\.addEventListener\('submit', function \(event\) \{/);
  assert.match(script, /event\.stopImmediatePropagation\(\)/);
  assert.match(script, /section\.getAttribute\('data-gift-required'\)/);
  assert.match(script, /select\.focus\(\)/);
  assert.match(script, /match\[1\] !== restoredPlaceholder/, '旧草稿里的占位文本恢复时忽略');
  const layout = fs.readFileSync(path.join(__dirname, '../src/views/scanPage/layout.js'), 'utf8');
  assert.ok(layout.indexOf('giftRowsScriptHtml()') < layout.indexOf('submitProgressScriptHtml('),
    '赠品校验脚本必须注册在提交拦截脚本之前（捕获阶段先拦住）');
});
