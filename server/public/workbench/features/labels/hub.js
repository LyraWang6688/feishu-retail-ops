import { escapeHtml } from '../../core/formatters.js';
import { PLACEHOLDER_STATUS } from '../shared/placeholder.js';

/**
 * 货品 → 标签打印：两张卡片。
 *
 *   标签二维码：一张卡、三个按钮（与「货品资料」的上新 / 完善 / 下架同一套 .entry-card-actions）
 *     · 扫码打印 / 批量打印 / 货品组打印
 *   销售凭证：一张卡、两个按钮
 *     · 纸质单据 → 80mm 小票打印
 *     · 电子单据 → 生成电子凭证，调起企业微信分享
 *
 * 2026-12-18 业务负责人口径：原来三张独立标签卡收进一张「标签二维码」卡；
 * 销售凭证分纸质单据 / 电子单据。旧链接、旧 single/group 打印路径一个字都不动。
 */
const actionHtml = (action) => '<a class="entry-card-action" href="' + escapeHtml(action.href || '') + '" '
  + 'data-label-card="' + escapeHtml(action.id || '') + '" '
  + 'data-tap-target="' + escapeHtml(action.tapTarget || ('label:' + (action.id || ''))) + '">'
  + escapeHtml(action.title || '') + '</a>';

const cardHtml = (card) => {
  if (Array.isArray(card.actions) && card.actions.length) {
    const cols = card.actions.length === 2 ? ' entry-card-actions--two' : '';
    return '<div class="entry-card entry-card--actions entry-card--wide" role="group" aria-label="'
      + escapeHtml(card.title || '') + '">'
      + '<div class="entry-card-head"><span class="icon">' + escapeHtml(card.icon || '') + '</span>'
      + '<h3>' + escapeHtml(card.title || '') + '</h3></div>'
      + '<div class="entry-card-actions' + cols + '">' + card.actions.map(actionHtml).join('') + '</div>'
      + '</div>';
  }
  if (card.placeholder === true) {
    return '<div class="entry-card disabled-card" data-placeholder-card="' + escapeHtml(card.id || '') + '">'
      + '<div class="icon">' + escapeHtml(card.icon || '') + '</div>'
      + '<h3>' + escapeHtml(card.title || '') + '</h3>'
      + '<span class="tag tag-info">' + escapeHtml(PLACEHOLDER_STATUS) + '</span></div>';
  }
  return '<a class="entry-card" href="' + escapeHtml(card.href || '') + '" rel="noopener"'
    + ' data-label-card="' + escapeHtml(card.id || '') + '"'
    + ' data-tap-target="' + escapeHtml(card.tapTarget || ('label:' + (card.id || ''))) + '">'
    + '<div class="icon">' + escapeHtml(card.icon || '') + '</div>'
    + '<h3>' + escapeHtml(card.title || '') + '</h3></a>';
};

export function createLabelPrintHubModule() {
  let host = null;
  let page = null;
  const render = () => {
    if (!host || !page) return;
    host.innerHTML = '<div class="domain-page" data-page-kind="label-print"><div class="domain-cards">'
      + (page.cards || []).map(cardHtml).join('\n') + '</div></div>';
  };
  return {
    resetToCards: render,
    mount(container, config) {
      host = container;
      page = config;
      if (typeof window !== 'undefined') window.addEventListener('pageshow', render);
      render();
    },
  };
}
