/** 采购页「建议报货清单」：合并补货 / 上新，统一按货号自然升序；上新同款优先。 */
import { escapeHtml } from '../../core/formatters.js';
import { newGroupHtml, replenishGroupHtml } from './render.js';
import { supplierFilteredBody, supplierTabsHtml } from './supplierFilter.js';
import { quantityOfProduct } from './store.js';
import { compareProductOrder } from '../shared/productOrder.js';

export const buildSuggestedBody = ({ replenishBody, newBody, config }) => {
  const newGroups = Array.isArray(newBody?.groups) ? newBody.groups : [];
  const newIds = new Set(newGroups.map((group) => group.productRecordId));
  const groups = [
    ...newGroups.map((group) => ({ ...group, source: 'new' })),
    ...((replenishBody?.groups || [])
      .filter((group) => !newIds.has(group.productRecordId))
      .map((group) => ({ ...group, source: 'replenish' }))),
  ];
  groups.sort(compareProductOrder);
  const days = Number(config.range?.days || newBody?.range?.days || replenishBody?.range?.days) || 7;
  return { groups, range: { days } };
};

export const rangeBarHtml = (days, config, options = {}) => {
  const range = options.text || String(config.range.suggested || '近 {days} 天，包含销售、上新、验收未到货').replace('{days}', String(days || config.range?.days || 7));
  return `<div class="pr-range-inline"><span>${escapeHtml(config.texts.rangeLabel)}</span><strong>${escapeHtml(range)}</strong></div>`
    + `<button type="button" class="pr-refresh" data-pr-refresh>${escapeHtml(config.texts.refresh)}</button>`;
};

/** 已报货（草稿合计 > 0）优先；同组保持原序（稳定排序）。 */
export const orderSuggestedGroups = (groups, draft) => [...(groups || [])].sort((left, right) => (
  (quantityOfProduct(draft, right.productRecordId) > 0 ? 1 : 0)
  - (quantityOfProduct(draft, left.productRecordId) > 0 ? 1 : 0)
));

export const suggestedHtml = ({ body, draft, store, supplierId = '', config, modify = false, todayActive = false, supplierGroups = null }) => {
  if (!body) return '';
  const filtered = supplierFilteredBody('suggested', body, supplierId, config, '', { allSuppliers: todayActive });
  // 2026-12-14（业务负责人）：已有报货数量（草稿 >0，绿色卡）的货品放前面；
  //   首次报货 / 修改单都按这个分组顺序。组内保持原货号顺序（稳定排序）。
  //   抽成 orderSuggestedGroups 供点击下一张卡片时只重排 DOM 也用同一判据。
  const ordered = orderSuggestedGroups(filtered.visible, draft);
  const cards = ordered.length
    ? ordered.map((group) => {
      return group.source === 'new'
        ? newGroupHtml(group, draft, store, config)
        : replenishGroupHtml(group, draft, store, config, { modify });
    }).join('')
    : `<div class="pr-empty">${escapeHtml(config.texts.suggestedEmpty)}</div>`;
  return `${supplierTabsHtml(supplierGroups || filtered.groups, filtered.supplierKey, config, { todayActive })}${cards}`;
};
