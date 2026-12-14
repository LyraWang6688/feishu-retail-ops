'use strict';

/**
 * 「其他配品」里勾选了「配品」的候选清单（资金页赠品下拉）。
 *
 * 口径（2026-11-11）：赠品候选只缓存「赠品 = true」的记录，未勾选的不进入
 * 赠品缓存；缓存仍走统一 configTableCache（24h TTL、lastGood），
 * 「其他配品」record_changed 时同时失效 `giftAccessory`。
 *
 * 只读：本模块不写飞书。
 */
const { readConfigTable } = require('./mirror/configRead');
const { textValue } = require('./v1BitableGateway');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { logWarn } = require('../utils/logger');

const createGiftAccessoryService = ({ gateway, table: tableOverride } = {}) => {
  if (!gateway) throw new Error('giftAccessoryService 需要 gateway');
  const table = tableOverride || V1_BITABLE_SCHEMA.tables.accessory;
  const enabled = Boolean(table?.tableId && table?.fields?.isGift);
  const salesQuantityField = table?.readOnlyFields?.salesQuantity?.name || '';
  const salesQuantityOf = (record) => {
    const value = Number(textValue(record?.fields?.[salesQuantityField]).replace(/,/g, '').trim());
    return Number.isFinite(value) ? value : 0;
  };
  // 配品选项 / 赠品选项共用：销售数量大的在前，同销量按名称。
  const sortBySales = (a, b) => b.salesQuantity - a.salesQuantity || a.name.localeCompare(b.name, 'zh-CN');

  const list = async () => {
    if (!enabled) return [];
    try {
      const records = await readConfigTable({
        gateway,
        tableKey: 'giftAccessory',
        loader: async () => {
          const all = await readConfigTable({ gateway, tableKey: 'accessory' });
          return (all || []).filter((record) => record?.fields?.[table.fields.isGift] === true);
        },
      });
      return (records || []).map((record) => ({
        record_id: record.record_id,
        name: textValue(record.fields?.[table.fields.name]).trim(),
        salesQuantity: salesQuantityOf(record),
      })).filter((item) => item.name).sort(sortBySales);
    } catch (error) {
      logWarn('workbench.accessories.gift_options_failed', {
        error: String(error?.message || error).slice(0, 200),
      });
      return [];
    }
  };

  const listAll = async () => {
    try {
      const records = await readConfigTable({ gateway, tableKey: 'accessory' });
      return (records || []).map((record) => ({
        record_id: record.record_id,
        name: textValue(record.fields?.[table.fields.name]).trim(),
        salesQuantity: salesQuantityOf(record),
      })).filter((item) => item.name).sort(sortBySales);
    } catch (error) {
      logWarn('workbench.accessories.options_failed', {
        error: String(error?.message || error).slice(0, 200),
      });
      return [];
    }
  };

  return { list, listAll };
};

module.exports = { createGiftAccessoryService };
