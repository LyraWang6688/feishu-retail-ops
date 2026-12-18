'use strict';

/**
 * 销售凭证 80mm 连续卷纸打印配置。
 *
 * 版式来源：2026-12-18 用户确认的 80mm 黑白样张，并在当日上午再次确认：
 *   · 顶部不加粗横线，纸面正上方直接是居中的「销售凭证」；
 *   · 2026-12-18：用户反馈还差一点顶距；实测原样张首行墨迹 1.06mm。
 *     改多档测后取 paddingTopMm=0.2：首行墨迹约 0.35mm，字完整不切；
 *     比原样张上移约 0.7mm。再往上是打印机固有起印空白，PDF 不能消。
 *   · 其余分隔线改细，靠留白区分区块；
 *   · 80mm 纸宽、连续卷纸，页面高度随内容变长。
 *
 * 设计坐标先用未缩放的 80mm 宽画，再整体乘 designScale：
 * 这是为了让 Chrome / Sumatra 的 100% 打印都能完整落在打印机安全区里。
 */
const SALES_VOUCHER_PRINT = Object.freeze({
  pageWidthMm: 80,
  designScale: 0.88,
  minPageHeightMm: 0,
  bottomSafetyMm: 24.2,
  paddingTopMm: 0.2,
  paddingXmm: 4,
  paddingBottomMm: 7,
  dpi: 203,
  jpegQuality: 92,
  // 每页最多显示多少条，前端选择列表用
  listLimit: 50,
  texts: Object.freeze({
    title: '销售凭证',
    caption: 'SALES RECEIPT',
    brand: '邯美皮鞋',
    orderLabel: '单号',
    salesTime: '销售时间',
    deliveryTime: '交付时间',
    recorder: '录单人',
    itemHeading: '商品明细',
    itemCountPrefix: '共 ',
    itemCountSuffix: ' 双',
    accessory: '配品',
    giftLabel: '赠品',
    paymentHeading: '收款明细',
    receivedPrefix: '已收 ¥',
    duePrefix: '待收 ¥',
    receiptTimePrefix: '收款时间 ',
    thanks: '感谢您的购买',
    noItems: '本单无商品明细',
    allReturned: '本单商品已退货',
    noPayments: '无收款记录',
    fine1: '本凭证为销售记录，非税务发票。',
    fine2: '退换货请出示本凭证，并以门店售后规则为准。',
    spotTradeType: '现货',
    undelivered: '未交付',
    sizeSuffix: ' 码',
    quantityOne: '数量 1',
    listPricePrefix: '销售单价 ¥',
    refundTag: '（已退款）',
    pendingTag: '（待平台结算）',
    rateLimited: '请求过于频繁，请稍后再试',
    paymentStatuses: Object.freeze({ paid: '已收款', deducted: '已抵扣', refunded: '已退款', directionRefund: '退回', unpaid: '未收款', pending: '待平台结算', unknownMethod: '未标明方式' }),
  }),
});

// 2026-12-18：同一份版式，纸质=黑白、digital=彩色。
// digital 同时用自己的一套上下留白：顶部 3mm（不再贴顶），底部安全区 3mm（不再留 24.2mm 切纸空白）。
// 纸质 print 的 0.2mm / 24.2mm 是此前按 80mm 连续卷纸样张实测调过的，保持不动。
const SALES_VOUCHER_THEMES = Object.freeze({
  print: Object.freeze({
    background: '#fff', title: '#000', caption: '#333', ink: '#000', secondary: '#333', faint: '#555',
    rule: '#000', ruleSoft: '#777', chipBg: '#fff', chipBorder: '#000', chipInk: '#000', amount: '#000',
    giftBg: '#fff', giftBorder: '#000', giftLabelBg: '#000', giftLabelInk: '#fff', fine: '#333',
    layout: Object.freeze({ paddingTopMm: 0.2, bottomSafetyMm: 24.2 }),
  }),
  digital: Object.freeze({
    background: '#f7faff', title: '#0f3b7a', caption: '#4b70a7', ink: '#162a45', secondary: '#465d78', faint: '#5f7691',
    rule: '#1c3d78', ruleSoft: '#b3c8df', chipBg: '#eaf3ff', chipBorder: '#a6c2e8', chipInk: '#2559b4', amount: '#0c49a1',
    giftBg: '#f4f7fb', giftBorder: '#cfdbea', giftLabelBg: '#e6eefb', giftLabelInk: '#36577f', fine: '#5f7590',
    layout: Object.freeze({ paddingTopMm: 3, bottomSafetyMm: 3 }),
  }),
});

const SALES_VOUCHER_ATTACHMENT = Object.freeze({
  fileNamePrefix: '销售凭证_',
  uploadOperation: '上传销售凭证附件',
  lookupReadyTimeoutMs: 10000,
  lookupReadyPollMs: 1000,
  lookupNotReadyMessage: '销售凭证商品货号（Lookup）尚未计算完成，暂不写入凭证附件',
});

const SALES_VOUCHER_FIELDS = Object.freeze({
  salesEntry: Object.freeze({
    orderNo: '销售单号', recordedAt: '录单日', recorder: '录单人', salesDetails: '销售明细',
    paymentRecords: '收款明细', accessory: '配品', accessoryAmount: '配品总额', gift: '赠品说明',
    dueAmount: '待收款', totalAmount: '总金额', salesVoucher: '销售凭证',
  }),
  salesDetail: Object.freeze({
    itemNo: '货号', category: '品类', color: '颜色', size: '尺码', actualAmount: '实收金额',
    listPrice: '销售单价', tradeType: '交易类型', fulfillmentStatus: '履约状态', deliveredAt: '交付日',
  }),
  paymentRecord: Object.freeze({
    method: '支付方式', status: '钱款状态', direction: '收支方向', amount: '交易金额', receivedAt: '收付日',
  }),
});

module.exports = { SALES_VOUCHER_PRINT, SALES_VOUCHER_FIELDS, SALES_VOUCHER_THEMES, SALES_VOUCHER_ATTACHMENT };
