'use strict';

/**
 * 「赠品管理」逐件落库（2026-12-09，业务负责人）。
 *
 * 一条赠品一行：赠品 = 配品记录（SingleLink → 其他配品明细）、数量、
 * 关联销售 = 本单销售主表记录（DuplexLink，反向字段「赠品管理」）。
 * 「销售日」是飞书自动字段、「价值」是公式 ⇒ 代码一个都不写。
 *
 * 🔴 幂等（2026-12-09 生产实测修正）：写之前**按销售单号查「赠品管理」**，已有行就整单跳过。
 *   ⚠️ 原来读的是「销售主表.赠品管理」这个**双向关联的反向字段** —— 生产实测 get 读回来是
 *      **null**（177 行历史赠品数据、关联销售都指着的主表记录，反向字段一样读不到）
 *      ⇒ 那条查重**永远判 0**，重试会重复写行。
 *   ⇒ 改成直接查赠品表：CurrentValue.[关联销售].contains("<销售单号>")
 *      （link 字段的 filter 只认**显示文本**，不认 record_id；2026-12-09 在生产表上验证过）。
 *
 * 🔴 失败往上抛给调用方：worker 里只记 warn、**不改销售结果** —— 赠品不是钱和货。
 */
const { relation } = require('./v1ReferenceResolver');
const { logInfo, logWarn } = require('../utils/logger');

const normalizeRows = (gifts) => (Array.isArray(gifts) ? gifts : [])
  .map((row) => ({
    recordId: String(row?.recordId ?? row?.record_id ?? '').trim(),
    quantity: Math.floor(Number(row?.quantity)),
  }))
  .filter((row) => Boolean(row.recordId) && Number.isFinite(row.quantity) && row.quantity > 0);

/** filter 字面量里的引号 / 反斜杠一律剔掉（单号是系统生成的，这里只做兜底）。 */
const filterSafe = (value) => String(value || '').replace(/["\\]/g, '').trim();

const createGiftRecordService = ({ gateway } = {}) => {
  if (!gateway) throw new Error('GiftRecordService requires gateway');

  const tableOf = () => gateway.table('giftRecord');

  /** 本单已有的赠品行（按销售单号查赠品表；查不到 = 还没写过）。 */
  const existingRowsOf = async (table, orderNo) => {
    const linkField = table.fields.salesEntry;
    const filter = 'CurrentValue.[' + linkField + '].contains("' + filterSafe(orderNo) + '")';
    const rows = await gateway.listByFilter('giftRecord', filter);
    return Array.isArray(rows) ? rows : [];
  };

  /**
   * @returns {Promise<{ok:boolean, written:number, skipped?:boolean, reason?:string}>}
   */
  // `append=true`（2026-12-09）：交割单分多次交付/收款时**追加**赠品行 —— 跳过「按单号查重」
  //   （那是扫码销售一次成单的幂等）；重复提交的幂等由调用方按 task_id 保证。
  const syncForSale = async ({ salesEntryRecordId = '', orderNo = '', gifts = [], correlation = {}, append = false } = {}) => {
    const entryId = String(salesEntryRecordId || '').trim();
    const saleNo = String(orderNo || '').trim();
    const rows = normalizeRows(gifts);
    if (!entryId || !rows.length) return { ok: true, written: 0, skipped: true, reason: 'nothing_to_write' };

    const table = tableOf();
    if (!table.tableId) {
      logWarn('sales.gift_record.skipped', {
        sales_entry_record_id: entryId, reason: 'table_not_configured', count: rows.length, ...correlation,
      });
      return { ok: false, written: 0, skipped: true, reason: 'table_not_configured' };
    }
    // 没有单号就没法查重 ⇒ **宁可不写**，也不冒重复写的险（单号由系统生成，正常必有）。
    if (!saleNo) {
      logWarn('sales.gift_record.skipped', {
        sales_entry_record_id: entryId, reason: 'order_no_missing', count: rows.length, ...correlation,
      });
      return { ok: false, written: 0, skipped: true, reason: 'order_no_missing' };
    }

    const existing = append ? [] : await existingRowsOf(table, saleNo);
    if (existing.length) {
      logInfo('sales.gift_record.skipped_existing', {
        sales_entry_record_id: entryId, order_no: saleNo, existing_count: existing.length, count: rows.length, ...correlation,
      });
      return { ok: true, written: 0, skipped: true, reason: 'already_written' };
    }

    await gateway.createBatch('giftRecord', rows.map((row) => ({
      gift: relation(row.recordId),
      quantity: row.quantity,
      salesEntry: relation(entryId),
    })), { correlation });

    logInfo('sales.gift_record.written', {
      sales_entry_record_id: entryId,
      order_no: saleNo,
      count: rows.length,
      gift_record_ids: rows.map((row) => row.recordId).join(','),
      ...correlation,
    });
    return { ok: true, written: rows.length };
  };

  return { syncForSale };
};

module.exports = { createGiftRecordService };
