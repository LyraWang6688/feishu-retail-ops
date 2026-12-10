'use strict';

/**
 * 已留存抵扣配置（2026-12-03 业务负责人定）。
 *
 * 口径：
 *   · 原「已留存」S交易明细抵扣新单，金额 = min(留存, 新单金额)；
 *   · 原记录状态改「**已抵扣**」（2026-12-10 业务负责人加的状态）——
 *     **不是「已收款」**：抵扣不是新收到的现金，改成已收款会让营业总额把这笔再算一次；
 *     关联原销售单 + 新销售单；
 *   · 新单 > 留存：客户补差价；
 *   · 新单 < 留存：剩余询问退款 / 继续留存；退款行或留存行只关联原单；
 *   · 新单 = 留存：不建额外收款/退款行；
 *   · 新单独立创建，不修改原销售单金额。
 */
const RETAINED_DEDUCTION = Object.freeze({
  action: 'retained_deduction',
  flowId: 'retainedDeduction',
  statuses: Object.freeze({
    retained: '已留存',
    // 2026-12-10：留存被消费后的终态（不是收入；报表按状态天然排除）。
    deducted: '已抵扣',
    paid: '已收款',
    pending: '待平台结算',
    refunded: '已退款',
  }),
  modes: Object.freeze({
    refund: 'refund',
    retained: 'retained',
    collect: 'collect',
  }),
  tradeTypeCode: 'SALE_CASH',
  newLineFulfillmentStatus: '已交付',
  stock: Object.freeze({
    kind: 'STOCK_SALE_DECREASE',
    quantity: 1,
    state: '门盒',
  }),
  money: Object.freeze({
    collectDirection: '收入',
    refundDirection: '退回',
    receiptKind: 'receipt',
    refundKind: 'refund',
    retainedKind: 'retained',
  }),
  texts: Object.freeze({
    needRequestId: '缺少请求标识（request_id）',
    invalidRequestId: '请求标识格式不对',
    needRetainedRecord: '缺少要抵扣的已留存记录',
    needProduct: '请选择要抵扣的新鞋',
    needSize: '请选择新鞋的尺码',
    needAmount: '请填写新鞋实收金额',
    invalidAmount: '新鞋实收金额无效',
    retainedNotFound: '找不到这条已留存记录',
    retainedNotAvailable: '这条记录不是可抵扣的已留存',
    retainedAmountInvalid: '留存金额无效，无法抵扣',
    retainedOrderMissing: '这条留存记录没有关联原销售单',
    productNotFound: '找不到新鞋货品',
    sizeNotFound: '找不到新鞋尺码',
    needMethod: '有差价时要选择收款/退款方式',
    unknownMethod: '支付方式管理里找不到这个方式',
    methodNotRefundable: '这个支付方式不能用于退款',
    needRemainderMode: '请选择剩余金额怎么处理',
    invalidRemainderMode: '剩余金额只能选择退款或继续留存',
    executeFailed: '抵扣提交失败，请稍后重试',
  }),
});

module.exports = { RETAINED_DEDUCTION };
