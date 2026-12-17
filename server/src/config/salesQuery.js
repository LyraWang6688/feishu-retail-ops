/**
 * 销售查询（只读）配置。
 * 2026-11-18 业务负责人确认的口径：
 *   · 营业总额 = S交易明细 收付日在区间内、钱款状态 ∈ {已收款, 待平台结算}
 *   · 销售数量 = 销售明细 销售日在区间内、履约状态 ∈ {已交付, 未交付}
 */
const SALES_QUERY = Object.freeze({
  paymentStatuses: Object.freeze(['已收款', '待平台结算']),
  fulfillmentStatuses: Object.freeze(['已交付', '未交付']),
  deliveredStatus: '已交付',
  undeliveredStatus: '未交付',
  pendingStatus: '待平台结算',
  refundStatus: '已退款',
  retainedStatus: '已留存',
  unpaidStatus: '未收款',
  // 售后情况用到的字面量（售后类型 / 明细状态）
  // 2026-12-10：预定拿走区按交易类型筛（明细「交易类型」→ 行为管理 code）。
  preorderTradeType: 'SALE_PREPAID',
  // 2026-12-17：销售数量按交易类型细分（已交付：现货/预定/换货；未交付：预定/换货）。
  spotTradeType: 'SALE_CASH',
  exchangeTradeType: 'SALE_EXCHANGE',
  returnType: '退货',
  exchangeType: '换货',
  unknownGroup: '未分类',
  unknownMethod: '未标注方式',
  invalidRangeMessage: '日期范围不合法',
  defaultOrderLimit: 500,
});

module.exports = { SALES_QUERY };
