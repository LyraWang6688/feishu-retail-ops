'use strict';

/**
 * 「供应分析 → 供应总览」只读归档口径（2026-12-05 业务负责人确认）。
 *
 * 四个指标（金额 + 数量）：
 *   总采购 = 采购增加；净采购 = 采购增加 − 采购减少
 *   总销售 = 销售减少；净销售 = 销售减少 − 销售增加
 *
 * 日期口径：
 *   · 采购金额/数量：到货日（金额在验收时才有）；
 *   · 销售金额/数量：交付日；
 *   · 退货：按退货发生月，不回冲原单月。
 *
 * 数据源：
 *   · 数量：库存流水的四个行为编码（手工调整/状态调整一律不算）；
 *   · 金额：采购主表 / P交易明细 / 销售明细 / S交易明细（退款单独列）。
 */
const SUPPLY_OVERVIEW = Object.freeze({
  granularities: Object.freeze([
    Object.freeze({ key: 'day', label: '日', defaultCount: 30, unit: 'day' }),
    Object.freeze({ key: 'week', label: '周', defaultCount: 12, unit: 'week' }),
    Object.freeze({ key: 'month', label: '月', defaultCount: 12, unit: 'month' }),
    Object.freeze({ key: 'quarter', label: '季', defaultCount: 8, unit: 'quarter' }),
    Object.freeze({ key: 'year', label: '年', defaultCount: 5, unit: 'year' }),
  ]),
  defaultGranularity: 'month',
  timeZone: 'Asia/Shanghai',
  // 页面区间上限：防止「日」粒度拉十年把页面拖死。
  maxRangeDays: 3660,
  maxBuckets: 400,
  maxLedgerRecords: 50000,
  statuses: Object.freeze({
    delivered: '已交付',
    returned: '已退货',
  }),
  // 采购主表「发生行为」的编码（库存流水那四个编码在 service 里从 movements 取，避免两处漂）
  purchaseBehaviors: Object.freeze({
    inbound: 'PURCHASE_IN',
    return: 'PURCHASE_RETURN',
  }),
  refundDirection: '退回',
  // P交易明细的「发生行为」是 Lookup 文本；含这个词即采购退货。
  transactionReturnText: '退货',
  reconciliationLabels: Object.freeze({
    purchaseGrossQty: '总采购数量',
    purchaseReturnQty: '采购退货数量',
    salesGrossQty: '总销售数量',
    salesReturnQty: '销售退货数量',
  }),
  labels: Object.freeze({
    unknownSupplier: '未分类',
    purchaseGross: '总采购',
    purchaseNet: '净采购',
    salesGross: '总销售',
    salesNet: '净销售',
    purchaseReturn: '采购退货',
    salesReturn: '销售退货',
    refunds: '退款',
  }),
  texts: Object.freeze({
    invalidRange: '日期范围不合法',
    rangeTooLarge: '日期范围太大，请缩小后再查',
    granularityInvalid: '时间粒度不合法',
  }),
  events: Object.freeze({
    failed: 'workbench.purchase.supply_overview.failed',
  }),
});

module.exports = { SUPPLY_OVERVIEW };
