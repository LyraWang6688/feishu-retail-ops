'use strict';

/**
 * 售后流水（独立 Base 表）配置。
 *
 * 一行 = 一次售后动作（一双原鞋）：
 *   · 退货：原明细 + 退款/留存 S 交易明细；
 *   · 换货：原明细 + 换货新明细 + 差价 S 交易明细。
 *
 * 售后类型不是自由文本，而是关联「行为管理」；这里只登记行为编码。
 * 换行为编码只改环境变量，不改逻辑。
 */
const { readString } = require('./envValue');

const AFTER_SALES_LEDGER = Object.freeze({
  codes: Object.freeze({
    return: readString(process.env, 'AFTER_SALES_LEDGER_RETURN_BEHAVIOR_CODE', 'SALE_RETURN'),
    exchange: readString(process.env, 'AFTER_SALES_LEDGER_EXCHANGE_BEHAVIOR_CODE', 'SALE_EXCHANGE'),
  }),
  moneyAction: Object.freeze({
    refund: '退款',
    retained: '留存',
    collectDiff: '补差价',
    refundDiff: '退差价',
    noDiff: '无差价',
    unpaidRetarget: '未收款改新金额',
  }),
  dataSource: Object.freeze({
    online: '线上',
    backfill: '补录',
  }),
  texts: Object.freeze({
    returnNoMoney: '未产生退款/留存',
  }),
});

module.exports = { AFTER_SALES_LEDGER };