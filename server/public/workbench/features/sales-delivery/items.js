/**
 * 「销售交割单」页的**逐条事项构建**（纯函数，无 DOM / 无网络）。
 *
 * 业务负责人 2026-10-29 定稿：
 *   · **一张卡 = 一个销售单号**（同一单号的多条明细放在同一张卡里，按行展示）；
 *   · 货未清：卡内列出全部「未交付」明细，每行一个「交付」按钮；
 *   · 钱未清：卡内列出全部明细，不出现交付按钮，只有付款入口；
 *   · 钱货都未清：卡内列出全部「未交付」明细（每行一个交付按钮）+ 付款入口；
 *   · 钱货都未清只进第三个 tab，不在前两个重复；
 *   · 销售单号只作内部聚合键，**不渲染**。
 */

import { tabKeyOf } from './filter.js';

const undeliveredDetailsOf = (group, statuses) => (group.details || [])
  // 只认「未交付」；售后状态（已换货/已退货/已赔货）按已结清算，不算货没交清。
  .filter((line) => line.fulfillmentStatus === statuses.undelivered);

/** 一张卡（一个销售单号）。 */
const cardOf = ({
  kind, group, details, hasAmounts = false, moneyKind = '',
  pendingAmount = group.pendingAmount, retainedAmount = group.retainedAmount,
  canPay = false, canDeduct = false,
}) => ({
  kind,
  moneyKind,
  // ⚠️ `orderNo` 只作内部排序 / 测试定位，**不渲染**（业务负责人：不显示销售单号）。
  orderNo: group.orderNo,
  salesEntryRecordId: group.salesEntryRecordId || '',
  soldAt: group.soldAt,
  details,
  payableAmount: group.payableAmount,
  pendingAmount,
  retainedAmount,
  hasAmounts,
  canPay,
  canDeduct,
  retainedPayments: (group.payments || []).filter((payment) => (
    payment.status === '已留存' && Number(payment.amount || 0) > 0
  )),
});

/**
 * 正常订单分组 → 三个 tab 的卡片（**每个销售单号只出一张卡**，只进一个 tab）。
 * @returns {Record<string, Array>} `{ [tab.key]: card[] }`
 */
export const buildTabItems = (groups = [], statuses = {}, tabs = []) => {
  const out = Object.fromEntries((Array.isArray(tabs) ? tabs : []).map((tab) => [tab.key, []]));
  for (const group of Array.isArray(groups) ? groups : []) {
    const tabKey = tabKeyOf(group, tabs);
    const tab = tabs.find((entry) => entry.key === tabKey);
    if (!tab) continue;
    if (tab.match === 'goodsOnly') {
      out[tab.key].push(cardOf({
        kind: 'goods', group, details: undeliveredDetailsOf(group, statuses), hasAmounts: false,
      }));
      continue;
    }
    if (tab.match === 'both') {
      out[tab.key].push(cardOf({
        kind: 'both', group, details: undeliveredDetailsOf(group, statuses), hasAmounts: true, pendingAmount: group.pendingAmount, retainedAmount: 0, canPay: true,
      }));
      continue;
    }
    // 钱未清 tab 分两个区域：未收款 / 已留存；同一单两边都有时各出一张卡。
    if (Number(group.pendingAmount || 0) > 0) {
      out[tab.key].push(cardOf({
        kind: 'money', moneyKind: 'unpaid', group, details: group.details || [],
        hasAmounts: true, pendingAmount: group.pendingAmount, retainedAmount: 0, canPay: true,
      }));
    }
    if (Number(group.retainedAmount || 0) > 0) {
      out[tab.key].push(cardOf({
        kind: 'retained', moneyKind: 'retained', group, details: group.details || [],
        hasAmounts: true, pendingAmount: 0, retainedAmount: group.retainedAmount, canDeduct: true,
      }));
    }
  }
  return out;
};
