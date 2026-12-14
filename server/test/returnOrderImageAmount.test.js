'use strict';

/** 2026-12-14：退货单不再显示金额（列与合计都去掉）；采购申请单布局不变。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPurchaseRequestSvg } = require('../src/services/purchaseRequestImageService');

const ITEMS = [
  { product_record_id: 'rec_coffee', item_no: '2601', color: '咖啡色', size: 39, quantity: 1, return_reason: '开胶' },
  { product_record_id: 'rec_coffee', item_no: '2601', color: '咖啡色', size: 41, quantity: 1, return_reason: '开胶' },
  { product_record_id: 'rec_cocoa', item_no: '2601', color: '可可色', size: 38, quantity: 1, return_reason: '断底' },
];

test('退货单：无金额列、无合计金额；保留货号/尺码×数量/退货原因/合计双数', () => {
  const svg = buildPurchaseRequestSvg({
    supplierName: '七匹狼/吉祥鸟', items: ITEMS, returnLayout: true, title: '邯美皮鞋退货单',
  });
  assert.match(svg, />货号</);
  assert.match(svg, />尺码×数量</);
  assert.match(svg, />退货原因</);
  assert.equal(svg.includes('>金额<'), false);
  assert.equal(svg.includes('合计金额'), false);
  assert.match(svg, /合计：3 双/);
  assert.match(svg, /开胶/);
});

test('采购申请单：仍是两列，不出现金额/退货原因', () => {
  const svg = buildPurchaseRequestSvg({ items: ITEMS });
  assert.match(svg, />货号</);
  assert.match(svg, />尺码×数量</);
  assert.equal(svg.includes('>金额<'), false);
  assert.equal(svg.includes('合计金额'), false);
});