'use strict';

/**
 * 验收快递费 → 费用流水（2026-12-15）。
 *
 * 只在鞋类验收 / 配品验收最终完成时写一条：费用类型=快递费，关联采购=供应主表批次，
 * 金额=页面填的整数，录入人=当前操作人。费用日走字段默认值（记录创建时间），支付方式/备注留空。
 * 同一批次已有一条快递费 ⇒ 不重复新建（异步重试 / 页面重提不会重复记账）。
 */
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID } = require('../config/expenseLedger');
const { relation, person } = require('./v1ReferenceResolver');
const { strictLinkedRecordIds } = require('./strictLinkIds');

/** 空 / undefined = 0（可选，不写）；有值必须是 >=0 的安全整数。 */
const parseExpressFee = (value) => {
  if (value === undefined || value === null || value === '') return { ok: true, value: 0 };
  const text = String(value).trim();
  if (!text) return { ok: true, value: 0 };
  if (!/^\d+$/.test(text)) return { ok: false, value: 0 };
  const number = Number(text);
  if (!Number.isSafeInteger(number)) return { ok: false, value: 0 };
  return { ok: true, value: number };
};

const createPurchaseExpressFeeService = ({ gateway } = {}) => {
  if (!gateway) throw new Error('PurchaseExpressFeeService requires gateway');
  const fields = () => V1_BITABLE_SCHEMA.tables.expenseLedger.fields;

  const recordForPurchase = async ({ batchRecordId, amount, operatorOpenId } = {}) => {
    const fee = parseExpressFee(amount);
    if (!fee.ok) throw new Error('快递费只收整数（可以留空）');
    const batchId = String(batchRecordId || '').trim();
    if (!fee.value) return { ok: true, skipped: true };
    if (!batchId) throw new Error('快递费缺少关联采购批次');
    const f = fields();
    const rows = await gateway.listAll('expenseLedger');
    const existing = (rows || []).find((row) => {
      const sameType = strictLinkedRecordIds(row.fields?.[f.type]).includes(EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID);
      const sameBatch = strictLinkedRecordIds(row.fields?.[f.purchaseBatch]).includes(batchId);
      return sameType && sameBatch;
    });
    if (existing) return { ok: true, created: false, recordId: existing.record_id || existing.recordId || '' };
    // gateway.create 收的是**语义键**（它自己映射成中文列名）；读表才用 fields() 的中文列名。
    const payload = {
      type: relation(EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID),
      amount: fee.value,
      purchaseBatch: relation(batchId),
    };
    if (String(operatorOpenId || '').trim()) payload.operator = person(operatorOpenId);
    const created = await gateway.create('expenseLedger', payload);
    return { ok: true, created: true, recordId: String(created?.recordId || created?.record_id || '') };
  };

  return { recordForPurchase };
};

module.exports = { parseExpressFee, createPurchaseExpressFeeService };
