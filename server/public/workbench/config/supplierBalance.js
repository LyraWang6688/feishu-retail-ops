import { SUPPLY_OVERVIEW_PAGE_URL } from './links.js';

/** 「供应 → 供应分析」页面文案 / API。 */
export const SUPPLIER_BALANCE_API = '/api/workbench/purchase/supplier-balances';

export const SUPPLIER_BALANCE_TEXTS = Object.freeze({
  tabsLabel: '供应分析视图',
  tabs: Object.freeze([
    { id: 'transactions', label: '交易流水' },
    // 2026-12-15：供应总览不再自研，直接外链到多维表格里的 BaseVibe 页面。
    { id: 'overview', label: '供应总览', href: SUPPLY_OVERVIEW_PAGE_URL },
  ]),
  searchPlaceholder: '搜索供应商',
  loading: '正在读取供应商余额…',
  failed: '飞书数据还在同步，请稍后刷新',
  empty: '当前没有需要展示的供应商。',
  noTransactions: '最近 30 天没有交易。',
  transactionsTitle: '最近 30 天交易',
  count: '共 {count} 个供应商',
});
