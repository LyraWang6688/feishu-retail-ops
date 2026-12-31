'use strict';
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createLabelPrintService } = require('../src/services/labelPrintService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const P = V1_BITABLE_SCHEMA.tables.product.fields;
const L = V1_BITABLE_SCHEMA.tables.liveInventory.fields;

const productRecord = () => ({
  record_id: 'rec_p1',
  fields: {
    [P.number]: '1138-19|黑色|女', [P.itemNo]: '1138-19', [P.color]: '黑色',
    [P.category]: '女', [P.price]: 149,
  },
});
const stockRecord = () => ({
  record_id: 'l1',
  fields: {
    [L.stockKey]: '1138-19|黑色|女|38', [L.state]: '门盒', [L.category]: '棉鞋',
    [L.size]: 38, [L.recordId]: 'rec_p1',
  },
});

const freshGateway = () => {
  const options = [];
  const record = (method, tableKey, extra) => options.push({ method, tableKey, ...extra });
  return {
    options,
    async listAll(tableKey, opts = {}) {
      record('listAll', tableKey, opts);
      if (tableKey === 'liveInventory') return [stockRecord()];
      if (tableKey === 'product') return [productRecord()];
      throw new Error(`unexpected table: ${tableKey}`);
    },
    async get(tableKey, id, opts = {}) {
      record('get', tableKey, { id, ...opts });
      if (tableKey === 'product' && id === 'rec_p1') return productRecord();
      return null;
    },
    async listByFilter(tableKey, filter, opts = {}) {
      record('listByFilter', tableKey, { filter, ...opts });
      return tableKey === 'liveInventory' ? [stockRecord()] : [];
    },
    create() { throw new Error('只读功能不许 create'); },
    update() { throw new Error('只读功能不许 update'); },
    delete() { throw new Error('只读功能不许 delete'); },
  };
};

test('AC-LFR1 扫码精确打印：货品与实时库存都绕过镜像直读飞书', async () => {
  const gateway = freshGateway();
  const service = createLabelPrintService(gateway, { config: { ...require('../src/config/labelPrint').LABEL_PRINT, labelList: { cacheTtlMs: 0 } } });
  const data = await service.labelForRecord('rec_p1');
  assert.equal(data.labels[0].number, '1138-19|黑色|女');
  assert.ok(gateway.options.length >= 2);
  for (const item of gateway.options) {
    assert.equal(item.bypassMirror, true, `${item.method} ${item.tableKey} 必须绕过镜像直读飞书`);
  }
});

test('AC-LFR2 列表打印（listLabels）整表读也绕过镜像直读飞书', async () => {
  const gateway = freshGateway();
  const service = createLabelPrintService(gateway, {
    config: { ...require('../src/config/labelPrint').LABEL_PRINT, labelList: { cacheTtlMs: 0 } },
  });
  const data = await service.listLabels({ keyword: '1138-19' });
  assert.equal(data.labels[0].number, '1138-19|黑色|女');
  assert.ok(gateway.options.length >= 2);
  for (const item of gateway.options) {
    assert.equal(item.bypassMirror, true, `${item.method} ${item.tableKey} 必须绕过镜像直读飞书`);
  }
});

test('AC-LFR3 货品组标签读取实时库存同样绕过镜像', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../src/services/labelGroupPrintService.js'), 'utf8',
  );
  assert.match(source, /gateway\.listByFilter\('liveInventory', filter, \{ retry, bypassMirror: true \}\)/);
});
