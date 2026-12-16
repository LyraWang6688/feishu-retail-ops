'use strict';

/**
 * 「销售 → 交割单」页面**只读数据源**的字段清单（配置先行）。
 *
 * 口径（业务负责人 2026-10-29 定稿）：
 *   · 判断只看两张表：销售明细（履约状态）+ 收款明细（收款状态），按销售单号关联；
 *   · 销售主表只用于把两边统一到「销售单号」；货品信息/颜色管理/尺码管理/收款方式管理只用于显示。
 *
 * ⚠️ 只读；这里一个写入点都没有，也不改任何业务表。
 */
/** 业务负责人 2026-10-29：待付 = 同一销售单号下「收款状态 = 未收款」的金额合计。 */
const UNPAID_PAYMENT_STATUS = '未收款';
const RETAINED_PAYMENT_STATUS = '已留存';
/** 页面只读「销售明细.库存数量」公式列（v1 schema 暂无语义键，页面配置里单独登记）。 */
const SALES_DETAIL_STOCK_FIELD = '库存数量';

const DELIVERY_PAYMENT = Object.freeze({
  paidStatus: '已收款',
  platformPendingStatus: '待平台结算',
  errors: Object.freeze({
    // ⭐ 2026-12-08（业务负责人）：飞书 1254607 抖动时，页面别再显示英文原文。
    // ⚠️ 不要把请求编号写进这句：页面 `core/ui.js` 的 describeError 会统一补「（请求编号：xxx）」。
    readTransient: '飞书暂时读不出来（不是您操作错了），请点「重新读取」再试一次',
    badRequestId: '付款请求缺少有效 request_id',
    missingOrder: '付款缺少销售主表 record_id',
    badAmount: '收款金额必须是大于 0 的两位小数',
    missingMethod: '付款缺少收款方式',
    methodNotFound: '收款方式不存在',
    orderNotFound: '销售订单不存在',
    orderNotPosted: '销售订单尚未确认入账',
    noPending: '没有待收款记录',
    multiplePending: '存在多条待收款记录，请先人工核对',
    badPendingAmount: '待收款金额无效',
    overPending: (amount) => `本次付款超过待付金额 ￥${amount}`,
    // 2026-12-08：多方式付款合计必须等于待付金额
    amountMismatch: (amount) => `各付款方式合计必须等于待付金额 ￥${amount}`,
    requestMismatch: 'request_id 对应的付款内容不一致',
    retryPending: '这次付款结果待核对，请勿重新提交',
  }),
});

/**
 * ⭐ 2026-12-08（业务负责人）：「按我们说的逻辑先做筛选，而不是全表读」。
 *  交割单/订单列表在**没传日期范围**时，默认只读最近 N 天（走既有的 readByDate 筛选路径）。
 *  - 0 = 不设默认范围（回到整表读，仅排障用）
 *  - 范围本身仍是既有口径：录单日 / 销售日 / 收付日
 */
const DELIVERY_READ_RANGE = Object.freeze({
  defaultDays: Number.isInteger(Number(process.env.WORKBENCH_DELIVERY_RANGE_DAYS))
    && Number(process.env.WORKBENCH_DELIVERY_RANGE_DAYS) >= 0
    ? Number(process.env.WORKBENCH_DELIVERY_RANGE_DAYS) : 90,
});

const TABLE_FIELD_KEYS = Object.freeze({
  salesEntry: Object.freeze([
    'orderNo', 'recordedAt', 'orderTotal', 'salesDetails', 'paymentRecords',
    // 销售查询订单卡：赠品 / 配品 / 配品总额。漏掉这三列会让接口永远返回空。
    'gift', 'accessory', 'accessoryAmount',
    // 2026-12-10：主表备注（订单卡显示在赠品/配品下面）。漏掉 ⇒ 过滤读永远返回空。
    'remark',
    // 订单卡第二行（2026-11-25 业务负责人定）：录单人 / 售后人。两列都是「人员」列。
    'sender', 'afterSalesBy',
    // ⭐ 2026-12-03：售后类型（多选：退货 / 换货 / 赔货），卡片只显示值、不显示标签。
    'afterSalesType',
  ]),
  // 2026-12-10（业务负责人）：「预定」标签不显示 —— 筛选读漏了交易类型这一列，
  //   `trade_type` 永远空串 ⇒ 共用订单卡只能显示已交付/未交付。必须读出来。
  salesDetail: Object.freeze([
    'salesEntry', 'product', 'size', 'fulfillmentStatus', 'stockQuantity',
    'actualAmount', 'soldAt', 'deliveredAt', 'categoryName', 'categoryType', 'tradeType',
  ]),
  // ⭐ 2026-12-03：`receiptId` 必须读 —— 销售分析「其中包括配品销售」要靠「交易明细ID」
  //   识别 `PX-` 开头的**独立配品单**（无关联销售单）。漏了它 ⇒ all_payments.receipt_id
  //   全是空串 ⇒ 独立配品单永远不算（生产实测近 7 天漏 ¥123.9）。
  paymentRecord: Object.freeze(['salesEntry', 'method', 'amount', 'status', 'tradeDirection', 'receivedAt', 'createdTime', 'receiptId']),
  // 2026-12-16：销售分析改读「配品销售」表，按「交易明细」关联到 paymentRecord；金额直接取行金额。
  accessorySale: Object.freeze(['amount', 'payment']),
  product: Object.freeze(['itemNo', 'color', 'number']),
  color: Object.freeze(['name']),
  sizeManagement: Object.freeze(['size']),
  paymentMethod: Object.freeze(['name']),
});

// 2026-12-09：交割单的「配品 / 赠品」行（交付 / 付款弹窗共用同一套校验与人话）。
const DELIVERY_ROWS = Object.freeze({
  errors: Object.freeze({
    accessoryRowInvalid: '配品要选名称、填数量',
    accessoryAmountInvalid: '配品金额必须大于 0',
    giftRowInvalid: '赠品要选名称、填数量',
    accessoryWriteFailed: '配品没有写进去',
    giftWriteFailed: '赠品没有写进去',
    paymentRecordMissing: '这张单还没有交易明细，无法写配品',
    overReceivable: (amount) => `收款合计超过应收 ￥${amount}`,
    multiplePending: '存在多条待收款记录，请先人工核对',
  }),
  // 未收行的收支方向与状态值（写 paymentRecord / 算已收时用；与 salesCorrection 同值）。
  tradeDirection: Object.freeze({ income: '收入' }),
  statuses: Object.freeze({ unpaid: UNPAID_PAYMENT_STATUS, refunded: '已退款', retained: '已留存' }),
});

module.exports = { TABLE_FIELD_KEYS, UNPAID_PAYMENT_STATUS, RETAINED_PAYMENT_STATUS, DELIVERY_PAYMENT, SALES_DETAIL_STOCK_FIELD, DELIVERY_READ_RANGE, DELIVERY_ROWS };
