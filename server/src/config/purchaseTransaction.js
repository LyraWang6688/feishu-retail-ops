/**
 * 验收 / 退货 → P交易明细（2026-11-20 业务负责人定稿）。
 * 只写：交易明细ID = 批次号-供应商名；报货批次号 = 供应主表关联。
 * P发生明细已删除，不再使用。
 */
module.exports = Object.freeze({
  targetTableKey: 'paymentTransaction',
  // 2026-12-08（业务负责人）：批次号里已经带供应商名，再拼一遍是多余的 ⇒ 只用批次号。
  //   只认新格式（不做旧格式兼容）；已有数据按新规则重跑一次。
  idTemplate: '{batchNo}',
  events: Object.freeze({
    created: 'purchase.payment_transaction.created',
    skipped: 'purchase.payment_transaction.skipped',
    failed: 'purchase.payment_transaction.failed',
  }),
});
