'use strict';

/**
 * 「交付日」写入（业务负责人 2026-12-03）：
 *   · 工作台交付 / 二次交付 = 交付动作发生那一刻（与库存流水 occurredAt 同值，epoch 毫秒）；
 *   · 重复交付不覆盖原值；
 *   · 字段映射在 v1BitableSchema.salesDetail.fields.deliveredAt。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { SalesDeliveryService } = require('../src/services/salesDeliveryService');
const { normalizeLinkFields } = require('./support/linkReadShape');

const fake = () => {
  const records = new Map([
    ['salesEntry', [{ record_id: 'order_1', fields: { 销售单号: 'XSD-001', 写入状态: '成功' } }]],
    ['salesDetail', [{ record_id: 'detail_1', fields: {
      销售单号: [{ record_ids: ['order_1'] }], 编号: [{ record_ids: ['product_1'] }],
      尺码: [{ record_ids: ['size_38'] }], 履约状态: '未交付', 实收金额: 100,
    } }]],
    ['sizeManagement', [{ record_id: 'size_38', fields: { 尺码: 38 } }]],
  ]);
  const gateway = {
    table: (key) => V1_BITABLE_SCHEMA.tables[key],
    validateTables: async () => [],
    listAll: async (key) => (records.get(key) || []).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) })),
    get: async (key, id) => {
      const row = (records.get(key) || []).find((item) => item.record_id === id);
      return row ? { record_id: row.record_id, fields: normalizeLinkFields(row.fields) } : undefined;
    },
    getBatch: async (key, ids) => (records.get(key) || []).filter((row) => ids.includes(row.record_id))
      .map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) })),
    update: async (key, id, values) => {
      const record = (records.get(key) || []).find((row) => row.record_id === id);
      Object.assign(record.fields, Object.fromEntries(Object.entries(values).map(([name, value]) => {
        const field = V1_BITABLE_SCHEMA.tables[key].fields[name];
        if (!field) throw new Error(`${key}: unknown field ${name}`);
        return [field, value];
      })));
      return record;
    },
  };
  return { gateway, records };
};

test('AC-DLV1 交付日 = 交付动作那一刻（与 occurredAt 同值）', async () => {
  const { gateway, records } = fake();
  const delivery = new SalesDeliveryService({ gateway, inventory: { applySale: async () => ({ sampleConsumedQuantity: 0 }) } });
  await delivery.deliver({ salesEntryRecordId: 'order_1', detailRecordIds: ['detail_1'], occurredAt: 1764000000000 });
  const fields = records.get('salesDetail')[0].fields;
  assert.equal(fields['履约状态'], '已交付');
  assert.equal(fields['交付日'], 1764000000000, '交付日写 epoch 毫秒，且与 occurredAt 同值');
});

test('AC-DLV2 🔴 重复交付不覆盖原交付日', async () => {
  const { gateway, records } = fake();
  const delivery = new SalesDeliveryService({ gateway, inventory: { applySale: async () => ({ sampleConsumedQuantity: 0 }) } });
  await delivery.deliver({ salesEntryRecordId: 'order_1', detailRecordIds: ['detail_1'], occurredAt: 1764000000000 });
  await delivery.deliver({ salesEntryRecordId: 'order_1', detailRecordIds: ['detail_1'], occurredAt: 1764000999999 });
  assert.equal(records.get('salesDetail')[0].fields['交付日'], 1764000000000);
  assert.equal(records.get('salesDetail')[0].fields['履约状态'], '已交付');
});

test('AC-DLV3 字段映射：salesDetail.fields.deliveredAt = 交付日（schema 闸门盯住）', () => {
  assert.equal(V1_BITABLE_SCHEMA.tables.salesDetail.fields.deliveredAt, '交付日');
});
