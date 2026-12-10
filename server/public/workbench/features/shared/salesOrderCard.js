import { escapeHtml } from '../../core/formatters.js';
import { SALES_ORDER_CARD as TEXT } from '../../config/salesOrderCard.js';

export const amountText = (value) => {
  const number = Number(value || 0);
  return '¥' + number.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
};

const timeOnlyText = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || '');
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (type) => (parts.find((part) => part.type === type) || {}).value || '';
  return get('hour') + ':' + get('minute');
};

const STATUS_CLASSES = TEXT.statusClasses || {};
const statusClass = (status) => {
  const key = Object.keys(STATUS_CLASSES)
    .find((name) => STATUS_CLASSES[name].text === String(status || '').trim());
  return key ? STATUS_CLASSES[key].className : 'back';
};

// ⭐ 2026-12-03：交付日（上海时区）。卡头按 MM-DD / MM-DD HH:mm，明细行精确到分。
const deliveryParts = (value) => {
  const date = new Date(Number(value));
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (type) => (parts.find((part) => part.type === type) || {}).value || '';
  return { month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
};
const deliveryTimeText = (value) => {
  const parts = deliveryParts(value);
  return parts ? parts.month + '-' + parts.day + ' ' + parts.hour + ':' + parts.minute : '';
};

/** 销售明细订单卡：销售查询与售后扫一扫共用同一份 DOM。 */
export const salesOrderCardHtml = (order, {
  highlightDetailId = '', actionDetailId = '', actionHtml = '', matchDetailId = '', strikeDelisted = false,
  // 2026-11-28：确认单才需要颜色与合计摘要；默认关闭，售后 / 销售查询一个字节不变。
  showColor = false, summaryHtml = '',
  // 2026-12-04：客户往来里只保留货品/尺码，金额与状态列不显示（其他页面默认保留）。
  hideDetailAmount = false, hideDetailStatus = false,
} = {}) => {
  const pays = (order.payments || []).length
    ? order.payments.map((payment) => {
      // ⭐ 2026-12-03：退款显示负数（收支方向=退回；没方向时回退看钱款状态）。
      const refund = String(payment.trade_direction || '').trim() === '退回'
        || String(payment.status || '').trim() === '已退款';
      const amount = (refund ? '−' : '') + amountText(payment.amount);
      return `<span class="sq-pay-tag${refund ? ' sq-pay-tag--refund' : ''}">${escapeHtml(payment.method)} <b>${escapeHtml(amount)}</b> · ${escapeHtml(payment.status)}</span>`;
    }).join('')
    : `<span class="sq-pay-tag">${TEXT.unpaid}</span>`;
  const gift = String(order.gift || '').trim();
  const accessory = String(order.accessory || '').trim();
  const benefits = (gift || accessory)
    ? '<div class="sq-benefits" data-sq-benefits>'
      + (gift ? '<span class="sq-benefit"><span class="sq-benefit-label">' + escapeHtml(TEXT.gift) + '：</span><span class="sq-benefit-value">' + escapeHtml(gift) + '</span></span>' : '')
      + (accessory ? '<span class="sq-benefit"><span class="sq-benefit-label">' + escapeHtml(TEXT.accessory) + '：</span><span class="sq-benefit-value">' + escapeHtml(accessory) + '</span></span>'
        + '<b class="sq-benefit-amount">' + escapeHtml(amountText(order.accessory_amount)) + '</b>' : '')
      + '</div>'
    : '';
  // 2026-12-10（业务负责人）：主表「备注」，显示在赠品/配品下面；空备注整行不渲染。
  const remark = String(order.remark || '').trim();
  const remarkHtml = remark
    ? '<div class="sq-order-remark" data-sq-remark><span class="sq-remark-label">' + escapeHtml(TEXT.remark) + '：</span><span class="sq-remark-value">' + escapeHtml(remark) + '</span></div>'
    : '';
  // ⭐ 2026-11-25：录单人 / 售后人（人员列）。没有值就不占位置 ——
  //   生产上「售后人」只有极少数单有值（3/122），整行空标签会把它变成噪音。
  const sender = String(order.sender || '').trim();
  const afterSales = String(order.after_sales_by || '').trim();
  const afterTypes = (Array.isArray(order.after_sales_type) ? order.after_sales_type : [])
    .map((value) => String(value || '').trim()).filter(Boolean);
  const afterTypeClass = afterTypes.length === 1
    ? ((TEXT.afterSalesTypeClasses || {})[afterTypes[0]] || '') : '';
  const afterTypeChip = afterTypes.length
    ? '<span class="sq-after-type' + (afterTypeClass ? ' sq-after-type--' + afterTypeClass : '') + '">' + escapeHtml(afterTypes.join('、')) + '</span>'
    : '';
  // 2026-12-10（业务负责人）：整单只要有一条预定明细，就带「预定」标签（与售后类型同排）。
  const hasPreorder = (Array.isArray(order.details) ? order.details : [])
    .some((detail) => String(detail?.trade_type || '').trim() === TEXT.preorderTradeType);
  const preorderChip = hasPreorder
    ? '<span class="sq-after-type sq-after-type--' + escapeHtml(TEXT.preorderClassName || 'preorder') + '">' + escapeHtml(TEXT.preorder) + '</span>'
    : '';
  const people = (sender || afterSales || afterTypeChip || preorderChip)
    ? '<div class="sq-order-people">'
      + (sender ? '<span class="sq-person sq-person--sender"><span class="sq-person-label">' + escapeHtml(TEXT.sender) + '</span><span class="sq-person-value">' + escapeHtml(sender) + '</span></span>' : '')
      + (afterSales ? '<span class="sq-person sq-person--after"><span class="sq-person-label">' + escapeHtml(TEXT.afterSales) + '</span><span class="sq-person-value">' + escapeHtml(afterSales) + '</span></span>' : '')
      + afterTypeChip
      + preorderChip
      + '</div>'
    : '';
  const detailColspan = 4 - (hideDetailAmount ? 1 : 0) - (hideDetailStatus ? 1 : 0);
  const details = (order.details || []).map((detail) => {
    const recordId = String(detail.record_id || '');
    const highlighted = Boolean(highlightDetailId && recordId === highlightDetailId);
    const hasAction = Boolean(actionHtml && actionDetailId && recordId === actionDetailId);
    const productClass = strikeDelisted && detail.delisted === true ? ' product-delisted' : '';
    // 2026-12-04（业务负责人）：预定是交易类型；预定行在状态位直接显示「预定」，
    //   与已交付/未交付无关（预定交付后仍显示预定）。
    // 2026-12-10（业务负责人修正）：预定不再盖掉履约状态 —— 状态位始终显示已交付/未交付；
    //   预定作为整单标签显示在「退货/换货」同一排（见上面的 preorderChip）。
    const statusText = detail.fulfillment_status || '';
    const statusClassName = statusClass(detail.fulfillment_status);
    const row = `<tr class="${highlighted ? 'sq-detail-highlight' : ''}" data-detail-id="${escapeHtml(recordId)}">
      <td class="sq-detail-product${productClass}">${escapeHtml(detail.number || detail.product || '')}${showColor && detail.color ? `<span class="sq-detail-color"> · ${escapeHtml(detail.color)}</span>` : ''}</td>
      <td class="sq-detail-size">${escapeHtml(detail.size == null ? '' : detail.size)} ${TEXT.sizeSuffix}</td>
      ${hideDetailAmount ? '' : `<td class="sq-detail-amount">${escapeHtml(amountText(detail.actual_amount))}</td>`}
      ${hideDetailStatus ? '' : `<td><span class="sq-status ${statusClassName}">${escapeHtml(statusText)}</span>${detail.delivered_at == null ? '' : '<small class="sq-detail-delivered-at">' + escapeHtml(deliveryTimeText(detail.delivered_at)) + '</small>'}</td>`}
    </tr>`;
    return row + (hasAction ? `<tr class="sq-detail-action-row"><td colspan="${detailColspan}">${actionHtml}</td></tr>` : '');
  }).join('');
  return `<div class="sq-order-scroll scroll-hint-wrap" data-scroll-wrap><div class="sq-order-viewport" data-scroll-area><article class="sq-order" data-as-match="${escapeHtml(matchDetailId || '')}">
    <div class="sq-order-head${people ? ' sq-order-head--people' : ''}">
      <div class="sq-order-title"><b>${escapeHtml(order.order_no)}</b><span class="sq-order-time">${escapeHtml(timeOnlyText(order.recorded_at))}</span></div>
      <div class="sq-order-total">${order.total_amount == null ? '—' : escapeHtml(amountText(order.total_amount))}</div>
      ${people}
      <div class="sq-order-pays">${pays}</div>
    </div>
    <table class="sq-detail-table"><tbody>${details}</tbody></table>
    ${summaryHtml ? `<div class="sq-order-summary" data-sq-summary>${summaryHtml}</div>` : ''}
    ${benefits}
    ${remarkHtml}
  </article></div></div>`;
};
