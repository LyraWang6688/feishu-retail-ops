/** 「供应 → 供应分析」页面文案 / API。 */
export const SUPPLIER_BALANCE_API = '/api/workbench/purchase/supplier-balances';

/** 「供应总览」：总/净采购、总/净销售（金额 + 数量）。 */
export const SUPPLY_OVERVIEW_API = '/api/workbench/purchase/supply-overview';
export const SUPPLY_OVERVIEW_GRANULARITIES = Object.freeze([
  { id: 'day', label: '日' },
  { id: 'week', label: '周' },
  { id: 'month', label: '月' },
  { id: 'quarter', label: '季' },
  { id: 'year', label: '年' },
]);
export const SUPPLY_OVERVIEW_TEXTS = Object.freeze({
  loading: '正在汇总供应数据…',
  failed: '供应数据读取失败，请稍后刷新。',
  empty: '当前区间没有采购或销售数据。',
  query: '查询',
  refunds: '退款',
  purchaseReturn: '采购退货',
  salesReturn: '销售退货',
  unmatched: '有 {count} 笔销售退货没匹配到原明细，金额未计入。',
  unknownSupplier: '未分类',
  reconcileOk: '单据数量与库存流水一致。',
  reconcileFailed: '单据数量与库存流水不一致：{rows}',
});

export const SUPPLIER_BALANCE_TEXTS = Object.freeze({
  tabsLabel: '供应分析视图',
  tabs: Object.freeze([
    { id: 'transactions', label: '交易流水' },
    { id: 'overview', label: '供应总览' },
  ]),
  searchPlaceholder: '搜索供应商',
  loading: '正在读取供应商余额…',
  failed: '飞书数据还在同步，请稍后刷新',
  empty: '当前没有需要展示的供应商。',
  noTransactions: '最近 30 天没有交易。',
  transactionsTitle: '最近 30 天交易',
  count: '共 {count} 个供应商',
});
