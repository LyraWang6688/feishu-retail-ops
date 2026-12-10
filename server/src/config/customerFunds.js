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
    contact: '联系方式',
    salesEntry: '销售单号',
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
  // S交易明细 → 客户资金往来（2026-12-03 业务负责人定）：
  //   · 未收款 / 已留存：保留在客户往来；金额 0 跳过；
  //   · 已收款 / 已退款：只结算已有行，不新建；
  //   · 待平台结算：暂不进入客户往来；
  //   · 删除：保留历史，不物理删除。
  sync: Object.freeze({
    sourceLabel: 'S交易明细',
    initPrefix: 'INIT:',
    statuses: Object.freeze({ unpaid: '未收款', retained: '已留存', deducted: '已抵扣', paid: '已收款', refunded: '已退款', pending: '待平台结算' }),
    types: Object.freeze({ unpaid: '客户未付款', retained: '客户留存款' }),
    openStatuses: Object.freeze(['未收款', '已留存']),
    // 2026-12-10：已抵扣 = 留存被消费，客户往来里算已结清（不再挂客户留存款）。
    settledStatuses: Object.freeze(['已收款', '已退款', '已抵扣']),
    settledStatus: '已结清',
    openStatus: '未结清',
  }),
  texts: Object.freeze({
    unassigned: '未填写客户',
    listFailed: '客户往来读取失败，请稍后刷新',
    saveFailed: '客户姓名保存失败',
    contactTooLong: '联系方式不能超过 50 个字',
  }),
  readOnlyFields: Object.freeze({
    unpaidAmount: Object.freeze({ name: '未付款金额', type: 20, uiType: 'Formula', writable: false }),
    depositAmount: Object.freeze({ name: '留存款金额', type: 20, uiType: 'Formula', writable: false }),
    balanceImpact: Object.freeze({ name: '本行变动额', type: 20, uiType: 'Formula', writable: false }),
    direction: Object.freeze({ name: '方向', type: 20, uiType: 'Formula', writable: false }),
  }),
});

module.exports = { CUSTOMER_FUNDS_TABLE };
