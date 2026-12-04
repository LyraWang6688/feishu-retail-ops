import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { ORDERS_API, ORDERS_TEXTS as T } from '../../config/orders.js';

/** 2026-12-04：销售录单「草稿单」独立页（原来在订单列表里展开）。 */
const fill = (template, values = {}) => String(template || '').replace(/\{(\w+)\}/g, (match, key) => (
  values[key] === undefined || values[key] === null ? '' : String(values[key])
));

export function createSalesDraftsModule() {
  let host = null;
  let drafts = [];
  let loading = true;
  let failed = false;
  let statusText = '';

  const render = () => {
    if (!host) return;
    const rows = drafts.map((draft) => (
      '<li class="draft-row" data-draft-id="' + escapeHtml(draft.draftId) + '">'
      + '<div class="draft-row__main"><b>' + escapeHtml(draft.number || draft.itemNo || draft.draftId) + '</b>'
      + '<span class="hint">' + escapeHtml(draft.step === 'payment' ? T.draftStepPayment : T.draftStepGoods)
      + ' · ' + escapeHtml(draft.itemCount ? fill(T.draftItems, { count: draft.itemCount }) : (draft.hasCurrentForm ? T.draftCurrentPair : fill(T.draftItems, { count: 0 }))) + '</span></div>'
      + '<button type="button" class="btn btn--ghost" data-draft-open="' + escapeHtml(draft.draftId) + '" data-draft-product="' + escapeHtml(draft.productRecordId || '') + '"' + (draft.productRecordId ? '' : ' disabled') + '>' + escapeHtml(T.draftOpen) + '</button>'
      + '<button type="button" class="btn btn--ghost" data-draft-delete="' + escapeHtml(draft.draftId) + '">' + escapeHtml(T.draftDelete) + '</button>'
      + '</li>'
    )).join('');
    const body = loading
      ? '<p class="section-loading">—</p>'
      : (failed ? '<p class="section-loading">' + escapeHtml(T.draftLoadFailed) + '</p>'
        : (drafts.length ? '<ul class="draft-list">' + rows + '</ul>' : '<p class="section-loading">' + escapeHtml(T.draftEmpty) + '</p>'));
    host.innerHTML = '<div class="domain-page drafts-page" data-drafts-page>'
      + '<p class="hint" data-drafts-status role="status">' + escapeHtml(statusText) + '</p>'
      + body + '</div>';
  };

  const load = async () => {
    loading = true;
    failed = false;
    statusText = '';
    render();
    try {
      const data = await api.get(ORDERS_API.drafts);
      drafts = Array.isArray(data?.drafts) ? data.drafts : [];
    } catch {
      failed = true;
      drafts = [];
    } finally {
      loading = false;
      render();
    }
  };

  const open = (draftId, productId) => {
    if (!productId) return;
    window.location.href = '/r/' + encodeURIComponent(productId)
      + '?from=sales&draft=' + encodeURIComponent(draftId);
  };

  const remove = async (draftId) => {
    if (!draftId || !window.confirm(T.draftDeleteConfirm)) return;
    try {
      try {
        await api.delete(ORDERS_API.drafts + '/' + encodeURIComponent(draftId));
      } catch (error) {
        if (error?.status !== 404) throw error;
      }
      drafts = drafts.filter((draft) => draft.draftId !== draftId);
      statusText = T.draftDeleted;
      failed = false;
    } catch {
      statusText = T.draftDeleteFailed;
      failed = true;
    }
    render();
  };

  return {
    mount(container) {
      host = container;
      host.addEventListener('click', (event) => {
        const openButton = event.target.closest('[data-draft-open]');
        if (openButton) {
          open(openButton.dataset.draftOpen, openButton.dataset.draftProduct);
          return;
        }
        const deleteButton = event.target.closest('[data-draft-delete]');
        if (deleteButton) void remove(deleteButton.dataset.draftDelete);
      });
      void load();
    },
  };
}
