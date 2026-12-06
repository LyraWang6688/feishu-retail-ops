'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildFlatDocumentSvg, renderFlatDocumentPng } = require('../src/services/purchaseRequestImageService');

const columns = [
  { key: 'name', label: '配品名称', width: 360, maxWidth: 336 },
  { key: 'spec', label: '规格说明', width: 300, maxWidth: 276 },
  { key: 'quantity', label: '数量', width: 160, maxWidth: 136 },
];

test('平铺单据：与鞋类共用标题/副标题/表格样式', () => {
  const svg = buildFlatDocumentSvg({
    title: '配品采购单',
    subtitle: '供应商：王丰收 · 报货批次号：B1 · 条数：1',
    columns,
    rows: [{ name: '棉垫', spec: '黑色', quantity: '3包' }],
  });
  assert.match(svg, /<svg[^>]*width="900"/);
  assert.match(svg, /配品采购单/);
  assert.match(svg, /供应商：王丰收/);
  assert.match(svg, /配品名称/);
  assert.match(svg, /棉垫/);
  assert.match(svg, /3包/);
  assert.doesNotMatch(svg, /undefined/);
});

test('平铺单据：空明细显示配置文案，金额在表底', () => {
  const svg = buildFlatDocumentSvg({
    title: '配品验收单', subtitle: '', columns, rows: [], amountText: '货单金额：430', emptyText: '本批次没有明细',
  });
  assert.match(svg, /本批次没有明细/);
  assert.match(svg, /货单金额：430/);
});

test('平铺单据 PNG：900px 宽，可被 sharp 输出', async () => {
  const png = await renderFlatDocumentPng({
    title: '配品采购单', subtitle: '供应商：王丰收', columns, rows: [{ name: '棉垫', spec: '黑色', quantity: '3包' }],
  });
  assert.ok(Buffer.isBuffer(png));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});
