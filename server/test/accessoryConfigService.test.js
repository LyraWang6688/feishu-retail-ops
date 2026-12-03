'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  listAccessories, createAccessory, updateAccessory, deleteAccessory,
} = require('../src/services/accessoryConfigService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const fields = V1_BITABLE_SCHEMA.tables.accessory.fields;
const salesField = V1_BITABLE_SCHEMA.tables.accessory.readOnlyFields.salesQuantity.name;
const physical = (patch) => Object.fromEntries(Object.entries(patch).map(([key, value]) => [fields[key] || key, value]));
const make = () => {
  const tables = [{
    record_id: 'a1',
    fields: { [fields.name]: '39元腰带', [fields.price]: 39, [fields.cost]: null, [fields.stockQuantity]: 4, [salesField]: 2, [fields.isGift]: true, [fields.sampleImage]: [{ file_token: 'img_1', name: 'a.jpg' }] },
  }, {
    record_id: 'a2',
    fields: { [fields.name]: '鞋油', [fields.price]: 15, [fields.cost]: 8, [fields.stockQuantity]: 12, [salesField]: 9, [fields.isGift]: true },
  }];
  let seq = 0;
  const gateway = {
    async listAll() { return tables; },
    async get(_table, id) { return tables.find((row) => row.record_id === id) || null; },
    async create(_table, patch) {
      seq += 1;
      const row = { record_id: 'a_new_' + seq, fields: physical(patch) };
      tables.push(row);
      return { recordId: row.record_id, record: row };
    },
    async update(_table, id, patch) {
      const row = tables.find((item) => item.record_id === id);
      Object.assign(row.fields, physical(patch));
      return row;
    },
    async delete(_table, id) {
      const index = tables.findIndex((row) => row.record_id === id);
      if (index >= 0) tables.splice(index, 1);
    },
  };
  return { gateway, tables };
};

test('配品列表按销售数量倒序；同销量再按名称', async () => {
  const { gateway } = make();
  const rows = await listAccessories(gateway);
  assert.deepEqual(rows.map((row) => row.name), ['鞋油', '39元腰带']);
  assert.deepEqual(rows.map((row) => row.salesQuantity), [9, 2]);
  assert.equal(rows.some((row) => Object.prototype.hasOwnProperty.call(row, 'category')), false);
});

test('名称全表唯一：同名拒绝，空格/大小写归一化后仍算同名', async () => {
  const { gateway } = make();
  await assert.rejects(
    () => createAccessory(gateway, { name: ' 39元腰带 ', price: 49 }),
    /已经有同名配品，不要重复添加/,
  );
  await assert.rejects(
    () => createAccessory(gateway, { name: '鞋油', price: 49 }),
    /已经有同名配品，不要重复添加/,
  );
  const created = await createAccessory(gateway, { name: '新腰带', price: 49 });
  assert.ok(created.recordId, 'create 返回真实 recordId，不能是空结果');
  assert.equal(created.name, '新腰带');
  assert.equal(created.isGift, false, '新建默认不勾选赠品');
});

test('新增配品写「录入员」= 当前操作人', async () => {
  const { gateway, tables } = make();
  await createAccessory(gateway, { name: '新腰带', price: 20, operatorOpenId: 'ou_1' });
  assert.deepEqual(tables.at(-1).fields[fields.enteredBy], [{ id: 'ou_1' }]);
});

test('编辑排除当前记录；改成别人名称仍拒绝', async () => {
  const { gateway } = make();
  const updated = await updateAccessory(gateway, 'a1', { name: '39元腰带', price: 42, stockQuantity: 7 });
  assert.equal(updated.price, 42);
  assert.equal(updated.stockQuantity, 7);
  assert.equal(updated.isGift, true, '没传赠品时不覆盖原值');
  await assert.rejects(
    () => updateAccessory(gateway, 'a1', { name: '鞋油', price: 42 }),
    /已经有同名配品，不要重复添加/,
  );
  const unchecked = await updateAccessory(gateway, 'a1', { name: '39元腰带', price: 42, stockQuantity: 7, isGift: false });
  assert.equal(unchecked.isGift, false);
  const kept = await updateAccessory(gateway, 'a1', { name: '39元腰带', price: 42, stockQuantity: 7 });
  assert.deepEqual(kept.sampleImage, undefined);
  assert.deepEqual(
    (await gateway.listAll('accessory')).find((row) => row.record_id === 'a1').fields[fields.sampleImage],
    [{ file_token: 'img_1', name: 'a.jpg' }],
    '不传 sampleImageToken ⇒ 样例图保留',
  );
  await updateAccessory(gateway, 'a1', { name: '39元腰带', price: 42, stockQuantity: 7, sampleImageToken: '' });
  assert.deepEqual(
    (await gateway.listAll('accessory')).find((row) => row.record_id === 'a1').fields[fields.sampleImage],
    [],
    '显式传空串才清空样例图',
  );
  await deleteAccessory(gateway, 'a1');
  const rows = await listAccessories(gateway);
  assert.equal(rows.some((row) => row.recordId === 'a1'), false);
});
