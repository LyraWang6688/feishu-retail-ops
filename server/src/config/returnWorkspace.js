'use strict';

/** 退货工作台（仿当季调整）的配置：只放阈值与人话，页面/服务不写死。 */
const { resolveMultiItemOrderConfig } = require('./multiItemOrder');

const MULTI = resolveMultiItemOrderConfig();

const RETURN_WORKSPACE = Object.freeze({
  maxItems: MULTI.maxProducts,
  maxLines: MULTI.maxLines,
  reasonMaxLength: 200,
  texts: Object.freeze({
    empty: '这一单还没有退货货品，先扫码添加一件。',
    itemMissing: '缺少货品或退货数量。',
    itemInvalid: '退货数量要填 1 以上的整数。',
    tooManyItems: '一单最多 {max} 个货品——先提交这一单，再开下一单。',
    tooManyLines: '一单最多 {max} 行——先提交这一单，再开下一单。',
    amountInvalid: '退货金额要填 0 或正数。',
    productMissing: '这个货品读不到，请重新扫码。',
    submitMissing: '还没有可提交的退货货品。',
    submitFailed: '退货提交没成功，请稍后重试。',
    submitPartial: '有一部分退货提交成功，另一部分失败；请不要重复提交已成功的货品。',
    unauthorized: '请先登录',
    genericFailed: '退货工作台出错了',
  }),
});

module.exports = { RETURN_WORKSPACE };
