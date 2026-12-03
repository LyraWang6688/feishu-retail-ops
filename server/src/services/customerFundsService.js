'use strict';

/**
 * 「客户资金往来」读写服务（2026-11-28）。
 *   · 只负责客户往来表；数据由初始化 / S交易明细同步写入。
 *   · 页面只允许改「客户」姓名；其余字段只读。
 *   · 客户姓名空白 = 等待用户在页面补录，不会伪造客户。
 */
const { CUSTOMER_FUNDS_TABLE } = require('../config/customerFunds');

const textOf = (value) => {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(',');
  if (typeof value === 'object') {
    if (value.text != null) return String(value.text);
    if (value.name != null) return String(value.name);
    if (Array.isArray(value.value)) return value.value.map(textOf).filter(Boolean).join(',');
    if (value.value != null) return textOf(value.value);
  }
  return '';
};

const numberOf = (value) => {
  const text = textOf(value).replace(/,/g, '').trim();
  const number = Number(text);
  return Number.isFinite(number) ? number : 0;
};

const UNASSIGNED = '__unassigned__';
const UNASSIGNED_LABEL = CUSTOMER_FUNDS_TABLE.texts.unassigned;

const createCustomerFundsService = ({ gateway } = {}) => {
  if (!gateway) throw new Error('CustomerFundsService requires gateway');
  const table = CUSTOMER_FUNDS_TABLE;
  const f = table.fields;

  const rowOf = (record) => {
    const fields = record?.fields || {};
    const customer = textOf(fields[f.customer]).trim();
    const unpaid = numberOf(fields[table.readOnlyFields.unpaidAmount.name]);
    const deposit = numberOf(fields[table.readOnlyFields.depositAmount.name]);
    return {
      recordId: String(record?.record_id || ''),
      customer,
      contact: textOf(fields[f.contact]).trim(),
      customerKey: customer || UNASSIGNED,
      customerLabel: customer || UNASSIGNED_LABEL,
      transactionId: textOf(fields[f.transactionId]).trim(),
      source: textOf(fields[f.source]).trim(),
      occurredAt: numberOf(fields[f.occurredAt]),
      salesOrder: textOf(fields[f.salesEntry]).trim(),
      sTransaction: textOf(fields[f.sTransaction]).trim(),
      paymentStatus: textOf(fields[f.paymentStatus]).trim(),
      originalAmount: numberOf(fields[f.originalAmount]),
      openAmount: numberOf(fields[f.openAmount]),
      openingBalance: numberOf(fields[f.openingBalance]),
      settleStatus: textOf(fields[f.settleStatus]).trim(),
      settledAt: numberOf(fields[f.settledAt]),
      businessType: textOf(fields[f.businessType]).trim(),
      purchaseContent: textOf(fields[f.purchaseContent]).trim(),
      unpaidAmount: unpaid,
      depositAmount: deposit,
      balanceImpact: numberOf(fields[table.readOnlyFields.balanceImpact.name]),
      direction: textOf(fields[table.readOnlyFields.direction.name]).trim(),
    };
  };

  const list = async () => {
    const records = await gateway.listAll('customerFunds');
    const rows = (records || []).map(rowOf)
      .sort((a, b) => (b.occurredAt || 0) - (a.occurredAt || 0) || a.transactionId.localeCompare(b.transactionId));
    const grouped = new Map();
    for (const row of rows) {
      const key = row.customerKey;
      const item = grouped.get(key) || {
        key, customer: row.customer, label: row.customerLabel,
        unpaidAmount: 0, depositAmount: 0, balanceImpact: 0, count: 0,
      };
      item.unpaidAmount += row.unpaidAmount;
      item.depositAmount += row.depositAmount;
      item.balanceImpact += row.balanceImpact;
      item.count += 1;
      grouped.set(key, item);
    }
    const customers = [...grouped.values()].sort((a, b) => {
      if (a.key === UNASSIGNED) return 1;
      if (b.key === UNASSIGNED) return -1;
      return a.label.localeCompare(b.label, 'zh-CN');
    });
    const totals = rows.reduce((acc, row) => ({
      unpaidAmount: acc.unpaidAmount + row.unpaidAmount,
      depositAmount: acc.depositAmount + row.depositAmount,
      balanceImpact: acc.balanceImpact + row.balanceImpact,
    }), { unpaidAmount: 0, depositAmount: 0, balanceImpact: 0 });
    return { rows, customers, totals };
  };

  const updateCustomer = async (recordId, customer, contact) => {
    const id = String(recordId || '').trim();
    if (!id) throw Object.assign(new Error('缺少客户往来记录'), { statusCode: 400 });
    const name = String(customer == null ? '' : customer).trim();
    if (name.length > 50) throw Object.assign(new Error('客户姓名不能超过 50 个字'), { statusCode: 400 });
    const patch = { customer: name };
    if (contact !== undefined) {
      const value = String(contact == null ? '' : contact).trim();
      if (value.length > 50) throw Object.assign(new Error(CUSTOMER_FUNDS_TABLE.texts.contactTooLong), { statusCode: 400 });
      patch.contact = value;
    }
    const current = await gateway.get('customerFunds', id);
    if (!current) throw Object.assign(new Error('客户往来记录不存在'), { statusCode: 404 });
    await gateway.update('customerFunds', id, patch);
    return { recordId: id, customer: name, ...(contact !== undefined ? { contact: patch.contact } : {}) };
  };

  return { list, updateCustomer };
};

module.exports = { createCustomerFundsService, UNASSIGNED, UNASSIGNED_LABEL };
