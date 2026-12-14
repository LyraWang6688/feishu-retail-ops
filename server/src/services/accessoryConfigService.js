'use strict';

/**
 * 配品配置（其他配品）的读写服务。
 *
 * 写入不是在这里直接做：HTTP 路由把 action 交给 PRODUCT_CONFIG_WRITE 异步任务，
 * 本文件只提供任务 worker 调用的纯业务函数。
 * 所有飞书写入仍走 gateway ⇒ feishuWriteScheduler。
 *
 * 2026-12-03：生产已删除「种类」字段与「其他配品种类」表 ⇒ 配品只剩名称。
 *   名称成为全局唯一键：新增/编辑都必须按规范化名称查重。
 */
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { person } = require('./v1ReferenceResolver');
const { readConfigTable } = require('./mirror/configRead');
const { markStale: invalidateConfigTable } = require('./mirror');

const userError = (message) => Object.assign(new Error(message), { statusCode: 400 });

const fieldsOf = () => V1_BITABLE_SCHEMA.tables.accessory.fields;
const salesQuantityField = () => V1_BITABLE_SCHEMA.tables.accessory.readOnlyFields?.salesQuantity?.name || '';
const normalizeName = (value) => String(value || '').trim().replace(/\s+/g, ' ');
const nameKey = (value) => normalizeName(value).toLocaleLowerCase('zh-CN');
const numberOrNull = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return number;
};

const mapAccessory = (record) => {
  const fields = fieldsOf();
  const row = record?.fields || {};
  const images = Array.isArray(row[fields.sampleImage]) ? row[fields.sampleImage] : [];
  return {
    recordId: String(record?.record_id || ''),
    name: normalizeName(row[fields.name]),
    price: numberOrNull(row[fields.price]),
    cost: numberOrNull(row[fields.cost]),
    stockQuantity: numberOrNull(row[fields.stockQuantity]),
    // 飞书 Lookup 汇总（配品销售.数量 SUM），只读；只用于排序，不参与写库。
    salesQuantity: numberOrNull(row[salesQuantityField()]) || 0,
    isGift: row[fields.isGift] === true,
    hasSampleImage: images.some((item) => item?.file_token || item?.fileToken),
    sampleImageUrl: record?.record_id ? `/api/workbench/products/accessories/${encodeURIComponent(record.record_id)}/sample-image` : '',
  };
};

const listAccessories = async (gateway) => {
  const records = await readConfigTable({ gateway, tableKey: 'accessory' });
  return (Array.isArray(records) ? records : [])
    .map(mapAccessory)
    .filter((item) => item.recordId && item.name)
    .sort((a, b) => b.salesQuantity - a.salesQuantity || a.name.localeCompare(b.name, 'zh-CN'));
};

/** 名称全局唯一（规范化：trim + 连续空白折叠 + 忽略大小写）。 */
const findDuplicate = async (gateway, { name, exceptRecordId = '' } = {}) => {
  const records = await listAccessories(gateway);
  const key = nameKey(name);
  return records.find((item) => item.recordId !== exceptRecordId && nameKey(item.name) === key) || null;
};

const normalizeInput = (input = {}) => {
  const name = normalizeName(input.name);
  const price = numberOrNull(input.price);
  if (!name) throw userError('配品名称不能为空');
  if (price === null || price < 0) throw userError('单价必须是非负数字');
  const cost = input.cost === '' || input.cost === undefined ? null : numberOrNull(input.cost);
  if (input.cost !== '' && input.cost !== undefined && (cost === null || cost < 0)) throw userError('成本必须是非负数字');
  const stockQuantity = input.stockQuantity === '' || input.stockQuantity === undefined
    ? null : numberOrNull(input.stockQuantity);
  if (input.stockQuantity !== '' && input.stockQuantity !== undefined
    && (stockQuantity === null || stockQuantity < 0 || !Number.isInteger(stockQuantity))) {
    throw userError('库存数量必须是非负整数');
  }
  const hasGift = Object.prototype.hasOwnProperty.call(input, 'isGift');
  return { name, price, cost, stockQuantity, isGift: hasGift ? input.isGift === true : undefined };
};

const createAccessory = async (gateway, input = {}) => {
  const value = normalizeInput(input);
  const duplicate = await findDuplicate(gateway, value);
  if (duplicate) throw userError('已经有同名配品，不要重复添加');
  const patch = {
    // 写库只传网关语义键；物理列名只用于读结果。
    name: value.name,
    price: value.price,
    cost: value.cost,
    stockQuantity: value.stockQuantity,
    isGift: value.isGift === true,
  };
  if (input.sampleImageToken) patch.sampleImage = [{ file_token: String(input.sampleImageToken) }];
  if (input.operatorOpenId) patch.enteredBy = person(input.operatorOpenId);
  const created = await gateway.create('accessory', patch);
  invalidateConfigTable('accessory');
  invalidateConfigTable('giftAccessory');
  // 网关 create 返回 { recordId, record }；map 需要 record 本体。
  return mapAccessory(created?.record || created);
};

const updateAccessory = async (gateway, recordId, input = {}) => {
  const id = String(recordId || '').trim();
  if (!id) throw userError('缺少配品记录 ID');
  const existing = await gateway.get('accessory', id);
  if (!existing) throw userError('配品不存在，请刷新后重试');
  const value = normalizeInput(input);
  const duplicate = await findDuplicate(gateway, { name: value.name, exceptRecordId: id });
  if (duplicate) throw userError('已经有同名配品，不要重复添加');
  const patch = {
    name: value.name,
    price: value.price,
    cost: value.cost,
    stockQuantity: value.stockQuantity,
  };
  if (value.isGift !== undefined) patch.isGift = value.isGift;
  if (input.sampleImageToken !== undefined) {
    patch.sampleImage = input.sampleImageToken
      ? [{ file_token: String(input.sampleImageToken) }] : [];
  }
  const updated = await gateway.update('accessory', id, patch);
  invalidateConfigTable('accessory');
  invalidateConfigTable('giftAccessory');
  return mapAccessory(updated);
};

const deleteAccessory = async (gateway, recordId) => {
  const id = String(recordId || '').trim();
  if (!id) throw userError('缺少配品记录 ID');
  await gateway.delete('accessory', id);
  invalidateConfigTable('accessory');
  invalidateConfigTable('giftAccessory');
  return { recordId: id };
};

module.exports = {
  listAccessories,
  createAccessory,
  updateAccessory,
  deleteAccessory,
  nameKey,
};
