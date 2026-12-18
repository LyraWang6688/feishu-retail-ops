import { PURCHASE_TRANSACTION_FORM_URL } from './links.js';

/** 「供应 → 货款支付」页面文案 / API（原「供应分析 → 交易流水」已移到供应）。 */
export const SUPPLIER_BALANCE_API = '/api/workbench/purchase/supplier-balances';

export const SUPPLIER_BALANCE_TEXTS = Object.freeze({
  pageTitle: '货款支付',
  noPermission: '货款支付只对结算人开放。',
  payAction: '付款',
  payAria: '给 {name} 付款',
  payFormUrl: PURCHASE_TRANSACTION_FORM_URL,
  searchPlaceholder: '搜索供应商',
  loading: '正在读取供应商余额…',
  failed: '飞书数据还在同步，请稍后刷新',
  empty: '当前没有需要展示的供应商。',
  noTransactions: '最近 30 天没有交易。',
  transactionsTitle: '最近 30 天交易',
  count: '共 {count} 个供应商',
});
