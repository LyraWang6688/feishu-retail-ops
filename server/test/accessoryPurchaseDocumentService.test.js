'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('../src/services/accessoryPurchaseDocumentService');

test('配品采购单 PNG：按行渲染，带规格说明和数量', async () => {
  const png = await render({
    title: '配品采购单', supplierName: '王丰收', batchNo: '王丰收-20261206-0001',
    rows: [
      { accessoryName: '水仙绵羊油', specification: '黑色，3包', quantity: 3 },
      { accessoryName: '乳胶垫', specification: '37-38码，10双', quantity: 10 },
    ],
  });
  assert.ok(Buffer.isBuffer(png));
  assert.ok(png.length > 1000);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});
