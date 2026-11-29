'use strict';

/**
 * 「客户资金往来」表配置（2026-11-28）。
 * 表由业务负责人新建；字段结构已由生产 Base 核实。
 * 只读公式字段不放进可写 fields。
 */
const CUSTOMER_FUNDS_TABLE = Object.freeze({
  tableName: '客户资金往来',
  tableId: process.env.FEISHU_V1_CUSTOMER_FUNDS_TABLE_ID,
  fields: Object.freeze({
    customer: '客户',
    salesEntry: '销售单号',
    note: '备注',
    transactionId: '交易明细ID',
    source: '来源',
    occurredAt: '交易日',
    sTransaction: 'S交易明细',
    paymentStatus: '钱款状态',
    originalAmount: '交易额',
    openAmount: '未结金额',
    openingBalance: '期初余额',
    settleStatus: '结清状态',
    settledAt: '结清日期',
    businessType: '业务类型',
    purchaseContent: '购买内容',
  }),
  texts: Object.freeze({
    unassigned: '未填写客户',
    listFailed: '客户往来读取失败，请稍后刷新',
    saveFailed: '客户姓名保存失败',
  }),
  readOnlyFields: Object.freeze({
    unpaidAmount: Object.freeze({ name: '未付款金额', type: 20, uiType: 'Formula', writable: false }),
    depositAmount: Object.freeze({ name: '留存款金额', type: 20, uiType: 'Formula', writable: false }),
    balanceImpact: Object.freeze({ name: '本行变动额', type: 20, uiType: 'Formula', writable: false }),
    direction: Object.freeze({ name: '方向', type: 20, uiType: 'Formula', writable: false }),
  }),
});

module.exports = { CUSTOMER_FUNDS_TABLE };
