'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMirrorStore } = require('../src/services/mirror/mirrorStore');
const { MIRROR_TABLES, MIRROR_TABLE_KEYS } = require('../src/config/mirrorTables');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-store-'));

test('AC-MIR-1 镜像存储：upsert / get / getBatch / listAll / remove / count', () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('product', { record_id: 'p1', fields: { itemNo: 'A1', number: 'N1', price: 10 } });
  store.upsert('product', { record_id: 'p2', fields: { itemNo: 'A2' } });
  assert.equal(store.count('product'), 2);
  assert.deepEqual(store.get('product', 'p1'), { record_id: 'p1', fields: { itemNo: 'A1', number: 'N1', price: 10 } });
  assert.equal(store.getBatch('product', ['p1', 'p2']).length, 2);
  assert.equal(store.listAll('product').length, 2);
  assert.equal(store.remove('product', 'p1'), true);
  assert.equal(store.count('product'), 1);
  assert.equal(store.get('product', 'p1'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-2 原始 fields 原样保存（含关联字段与未登记列）', () => {
  const dir = tempDir();
  const store = createMirrorStore({ dir, flushDelayMs: 0 });
  store.load();
  store.upsert('salesEntry', {
    record_id: 'e1',
    fields: { orderNo: 'XSD-1', remark: '备注', salesDetails: [{ record_ids: ['d1'] }], 不该存: 'x' },
  });
  const row = store.get('salesEntry', 'e1');
  assert.equal(row.fields.orderNo, 'XSD-1');
  assert.equal(row.fields.remark, '备注');
  assert.deepEqual(row.fields.salesDetails, [{ record_ids: ['d1'] }]);
  assert.equal(row.fields['不该存'], 'x', '原样保存，不做裁剪');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-3 落盘后可重载；未登记表写入被忽略', () => {
  const dir = tempDir();
  const first = createMirrorStore({ dir, flushDelayMs: 0 });
  first.load();
  first.upsert('color', { record_id: 'c1', fields: { name: '黑色' } });
  assert.equal(first.upsert('未登记表', { record_id: 'x', fields: { a: 1 } }), false);
  first.flush();
  const second = createMirrorStore({ dir, flushDelayMs: 0 });
  second.load();
  assert.deepEqual(second.get('color', 'c1'), { record_id: 'c1', fields: { name: '黑色' } });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-4 文件损坏不影响启动（记 warn 后当空表）', () => {
  const dir = tempDir();
  const warn = [];
  fs.writeFileSync(path.join(dir, 'product.json'), '{坏掉的 json');
  const store = createMirrorStore({ dir, flushDelayMs: 0, logger: { warn: (event, meta) => warn.push([event, meta]), info: () => {} } });
  store.load();
  assert.equal(store.count('product'), 0);
  assert.equal(warn[0][0], 'mirror.load.failed');
  store.upsert('product', { record_id: 'p1', fields: { itemNo: 'A1' } });
  assert.equal(store.count('product'), 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-MIR-5 字段登记：18 张表，且每个字段都在 schema 里存在（防拼错）', () => {
  assert.equal(MIRROR_TABLE_KEYS.length, 18);
  for (const tableKey of MIRROR_TABLE_KEYS) {
    const table = V1_BITABLE_SCHEMA.tables[tableKey];
    assert.ok(table, `schema 缺少表 ${tableKey}`);
    const fields = table.fields || {};
    const readOnly = table.readOnlyFields || {};
    const exists = (key) => Boolean(fields[key] || (readOnly[key] && readOnly[key].name));
    for (const key of MIRROR_TABLES[tableKey].fields) {
      assert.ok(exists(key), `${tableKey} 的字段 ${key} 不在 schema 里（含只读字段）`);
    }
    for (const key of MIRROR_TABLES[tableKey].dateFields || []) {
      assert.ok(MIRROR_TABLES[tableKey].fields.includes(key), `${tableKey} 的日期字段 ${key} 不在镜像字段里`);
    }
    for (const key of MIRROR_TABLES[tableKey].numberFields || []) {
      assert.ok(MIRROR_TABLES[tableKey].fields.includes(key), `${tableKey} 的数值字段 ${key} 不在镜像字段里`);
    }
  }
});