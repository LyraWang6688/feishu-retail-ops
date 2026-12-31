'use strict';

/**
 * 2026-12-31：货品/实时库存镜像的「公式列是否跟上」判据与货品回读重试。
 *
 * 背景：改「货号」后，飞书对货品行发 record_changed，但公式列（货品.编号、
 * 实时库存.库存键）可能还没重算完。镜像同步立刻回读会把旧公式值写进镜像，
 * 之后没有事件再触发回读 ⇒ 标签打印等读镜像的地方一直拿到旧编号。
 *
 * 判据只读 schema 的字段映射，不写死物理列名：
 *   · 货品.编号 应为 「货号|颜色|类别」
 *   · 实时库存.库存键 应为 「货品.编号|尺码」
 * 任一段缺失时无法判断 ⇒ 视为已稳定（不因为读不到就无限重试）。
 */
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { MIRROR_FORMULA_SYNC } = require('../../config/mirrorFormulaSync');
const { textValue } = require('../v1BitableGateway');
const { logWarn } = require('../../utils/logger');

const defaultSleep = (ms) => (ms > 0 ? new Promise((resolve) => { setTimeout(resolve, ms); }) : Promise.resolve());
const trimmed = (value) => textValue(value).trim();
const productFields = () => V1_BITABLE_SCHEMA.tables?.product?.fields || {};
const liveInventoryFields = () => V1_BITABLE_SCHEMA.tables?.liveInventory?.fields || {};

/** 货品「编号」的期望值（货号|颜色|类别）；任一段缺失 ⇒ 空串（不判断）。 */
const productNumberExpected = (record) => {
  const fields = productFields();
  const f = record?.fields || {};
  if (!fields.number || !fields.itemNo || !fields.color || !fields.category) return '';
  const itemNo = trimmed(f[fields.itemNo]);
  const color = trimmed(f[fields.color]);
  const category = trimmed(f[fields.category]);
  if (!itemNo || !color || !category) return '';
  return `${itemNo}|${color}|${category}`;
};

const productFormulaSettled = (record) => {
  const expected = productNumberExpected(record);
  if (!expected) return true;
  return trimmed(record?.fields?.[productFields().number]) === expected;
};

const liveInventoryFormulaSettled = (row, productNumber) => {
  const fields = liveInventoryFields();
  const f = row?.fields || {};
  const size = trimmed(f[fields.size]);
  const number = String(productNumber || '').trim();
  if (!fields.stockKey || !fields.size || !number || !size) return true;
  return trimmed(f[fields.stockKey]) === `${number}|${size}`;
};

/** 货品回读：公式列没跟上就小间隔重试，直到跟上或达到上限；返回最后一次读到的记录。 */
const settleProductRead = async ({
  readGateway, recordId, record, config = MIRROR_FORMULA_SYNC, sleep = defaultSleep, logger = logWarn,
} = {}) => {
  const maxAttempts = Math.max(1, Number(config?.maxAttempts) || 1);
  const delayMs = Math.max(0, Number(config?.delayMs) || 0);
  let current = record;
  let attempts = 1;
  while (attempts < maxAttempts && !productFormulaSettled(current)) {
    await sleep(delayMs);
    attempts += 1;
    try {
      // eslint-disable-next-line no-await-in-loop
      const next = await readGateway.get('product', recordId);
      if (next) current = next;
    } catch (_) {
      break;
    }
  }
  if (!productFormulaSettled(current)) {
    logger('mirror.formula_sync.unsettled', {
      table_key: 'product', record_id: recordId, attempts,
    });
  }
  return current;
};

module.exports = {
  productNumberExpected,
  productFormulaSettled,
  liveInventoryFormulaSettled,
  settleProductRead,
};
