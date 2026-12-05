'use strict';

/**
 * 销售分析 · 售后流水读取（按「售后完成日」区间）。
 *
 * 一行 = 一次售后动作；返回原鞋、钱款、换货新鞋三块，供概览逐条展示。
 * 只读；表为空/读失败由调用方兜底到旧汇总。
 */
const { dateRangeFormula } = require('./bitableFilterFormula');
const { textValue } = require('./v1BitableGateway');
const { AFTER_SALES_LEDGER } = require('../config/afterSalesLedger');

const first = (value) => (Array.isArray(value) ? value[0] : value);
const cellText = (value) => String(textValue(first(value)) || '').trim();
const cellNumber = (value) => {
  const text = cellText(value);
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};

const createAfterSalesLedgerReadService = ({ gateway } = {}) => {
  if (!gateway) throw new Error('AfterSalesLedgerReadService requires gateway');

  const listByCompletedAt = async ({ from = '', to = '', today = '' } = {}) => {
    const table = gateway.table('afterSalesLedger');
    const fields = table.fields || {};
    const readOnly = table.readOnlyFields || {};
    const filter = dateRangeFormula(fields.completedAt, from, to, today);
    if (!filter) return [];
    const fieldNames = [...new Set([
      ...Object.values(fields),
      ...Object.values(readOnly).map((item) => item.name),
    ].filter(Boolean))];
    const rows = await gateway.listByFilter('afterSalesLedger', filter, { fieldNames });
    return (rows || []).map((row) => {
      const f = row.fields || {};
      const lookup = (key) => f[readOnly[key]?.name];
      const rawAction = cellText(f[fields.afterSalesType]);
      const moneyAction = cellText(f[fields.moneyAction]);
      const diffAmount = cellNumber(f[fields.diffAmount]);
      const sAmount = cellNumber(lookup('moneyAmount'));
      const newPart = {
        item_no: cellText(lookup('newItemNo')),
        color: cellText(lookup('newColor')),
        size: cellText(lookup('newSize')),
        amount: cellNumber(lookup('newAmount')),
        diff_amount: diffAmount,
      };
      const hasExchange = Boolean(newPart.item_no || newPart.color || newPart.size || newPart.amount != null);
      return {
        record_id: row.record_id,
        action: rawAction,
        completed_at: cellNumber(f[fields.completedAt]),
        order_no: cellText(f[fields.salesEntry]),
        original: {
          sold_at: cellNumber(lookup('originalSoldAt')),
          amount: cellNumber(lookup('originalAmount')),
          item_no: cellText(lookup('originalItemNo')),
          color: cellText(lookup('originalColor')),
          size: cellText(lookup('originalSize')),
        },
        money: {
          action: moneyAction,
          amount: sAmount == null ? (moneyAction && moneyAction !== AFTER_SALES_LEDGER.moneyAction.noDiff ? diffAmount : null) : sAmount,
          method: cellText(lookup('moneyMethod')),
          received_at: cellNumber(lookup('moneyReceivedAt')),
        },
        exchange: hasExchange ? newPart : null,
        operator: cellText(f[fields.afterSalesBy]),
        data_source: cellText(f[fields.dataSource]),
        remark: cellText(f[fields.remark]),
      };
    }).sort((a, b) => Number(b.completed_at || 0) - Number(a.completed_at || 0));
  };

  return { listByCompletedAt };
};

module.exports = { createAfterSalesLedgerReadService };