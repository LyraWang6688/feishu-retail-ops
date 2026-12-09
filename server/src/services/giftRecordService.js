'use strict';

/**
 * 「赠品管理」逐件落库（2026-12-09，业务负责人）。
 *
 * 一条赠品一行：赠品 = 配品记录（SingleLink → 其他配品明细）、数量、
 * 关联销售 = 本单销售主表记录（DuplexLink，反向字段「赠品管理」）。
 * 「销售日」是飞书自动字段、「价值」是公式 ⇒ 代码一个都不写。
 *
 * 🔴 幂等：写之前先读**本单主表的反向字段「赠品管理」**，已经有行就整单跳过
 *   （重试 / 部分失败后的重放都不叠加）。
 *   ⚠️ 刻意**不用** filter 过滤关联字段：那种形状没有接口证据（issue #1074）；
 *      反向字段的读形状有证据（listAll / get = [{ record_ids }]），走 strictLinkedRecordIds。
 *
 * 🔴 失败往上抛给调用方：worker 里只记 warn、**不改销售结果** —— 赠品不是钱和货。
 */
const { relation } = require('./v1ReferenceResolver');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { logInfo, logWarn } = require('../utils/logger');

const normalizeRows = (gifts) => (Array.isArray(gifts) ? gifts : [])
  .map((row) => ({
    recordId: String(row?.recordId ?? row?.record_id ?? '').trim(),
    quantity: Math.floor(Number(row?.quantity)),
  }))
  .filter((row) => Boolean(row.recordId) && Number.isFinite(row.quantity) && row.quantity > 0);

const createGiftRecordService = ({ gateway } = {}) => {
  if (!gateway) throw new Error('GiftRecordService requires gateway');

  const tableOf = () => gateway.table('giftRecord');

  /** 本单已有的赠品行（读销售主表的反向字段）。读失败往上抛 ⇒ 宁可跳过写，也不重复写。 */
  const existingRowsOf = async (salesEntryRecordId) => {
    const table = tableOf();
    const backField = String(table.backFieldOnSalesEntry || '').trim();
    if (!backField) return [];
    const entry = await gateway.get('salesEntry', salesEntryRecordId);
    return strictLinkedRecordIds(entry?.fields?.[backField]);
  };

  /**
   * @returns {Promise<{ok:boolean, written:number, skipped?:boolean, reason?:string}>}
   */
  const syncForSale = async ({ salesEntryRecordId = '', gifts = [], correlation = {} } = {}) => {
    const entryId = String(salesEntryRecordId || '').trim();
    const rows = normalizeRows(gifts);
    if (!entryId || !rows.length) return { ok: true, written: 0, skipped: true, reason: 'nothing_to_write' };

    const table = tableOf();
    if (!table.tableId) {
      logWarn('sales.gift_record.skipped', {
        sales_entry_record_id: entryId, reason: 'table_not_configured', count: rows.length, ...correlation,
      });
      return { ok: false, written: 0, skipped: true, reason: 'table_not_configured' };
    }

    const existing = await existingRowsOf(entryId);
    if (existing.length) {
      logInfo('sales.gift_record.skipped_existing', {
        sales_entry_record_id: entryId, existing_count: existing.length, count: rows.length, ...correlation,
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
      count: rows.length,
      gift_record_ids: rows.map((row) => row.recordId).join(','),
      ...correlation,
    });
    return { ok: true, written: rows.length };
  };

  return { syncForSale };
};

module.exports = { createGiftRecordService };
