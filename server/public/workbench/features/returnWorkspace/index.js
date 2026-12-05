import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { describeError } from '../../core/ui.js';
import { scanCodeRaw, scanTargetUrl } from '../scan/launch.js';
import { showErrorToast, showToast } from '../shared/toast.js';
import { RETURN_WORKSPACE_UI as UI } from '../../config/returnWorkspace.js';

const T = UI.texts;
const money = (cents) => {
  const n = Number(cents);
  return Number.isInteger(n) && n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2);
};
const parseCents = (text) => {
  const raw = String(text || '').replace(/[^0-9.]/g, '');
  if (raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
};

export function mountReturnWorkspace(host) {
  if (!host) return undefined;
  const state = {
    draft: { items: [], totalQuantity: 0, totalAmountCents: 0 },
    tab: 'adjust', product: null, entries: new Map(), amount: '', manual: false, busy: false, submitKey: '',
  };
  const cost = () => {
    const value = Number(state.product && state.product.costAmount);
    return Number.isFinite(value) && value > 0 ? value : null;
  };
  const entries = () => [...state.entries.entries()]
    .map(([size, quantity]) => ({ size: String(size), quantity: Number(quantity) }))
    .filter((entry) => Number.isInteger(entry.quantity) && entry.quantity > 0);
  const autoCents = () => {
    const unit = cost();
    if (unit === null) return null;
    const qty = entries().reduce((sum, entry) => sum + entry.quantity, 0);
    return Math.round(unit * 100) * qty;
  };
  const setAmount = (text) => {
    const input = host.querySelector('[data-return-amount]');
    if (input && input.value !== text) input.value = text;
  };
  const refreshAmountUi = () => {
    const reset = host.querySelector('[data-return-amount-reset]');
    const hint = host.querySelector('[data-return-amount-hint]');
    const value = host.querySelector('[data-return-amount]');
    if (reset) reset.hidden = !state.manual || cost() === null;
    if (hint) hint.hidden = cost() !== null || String(value && value.value || '').trim() !== '';
  };
  const applyAuto = () => {
    if (state.manual) return;
    const cents = autoCents();
    state.amount = cents === null ? '' : money(cents);
    setAmount(state.amount);
    refreshAmountUi();
  };
  const total = () => ({
    count: state.draft.items.reduce((sum, item) => sum + item.entries.reduce((n, entry) => n + Number(entry.quantity || 0), 0), 0),
    cents: state.draft.items.reduce((sum, item) => sum + (Number.isInteger(item.amountCents) ? item.amountCents : 0), 0),
  });

  const load = async () => {
    const data = await api.get(UI.api.draft);
    state.draft = { items: Array.isArray(data.items) ? data.items : [], totalQuantity: data.totalQuantity || 0, totalAmountCents: data.totalAmountCents || 0 };
    render();
  };
  const productTitle = (product) => [product && (product.itemNo || product.number), product && product.color].filter(Boolean).join(' · ');
  const itemTitle = (item) => [item.itemNo || item.number, item.color].filter(Boolean).join(' · ');

  const renderBottom = () => {
    const box = host.querySelector('[data-return-bottom]');
    if (!box) return;
    const value = total();
    box.innerHTML = `<div class="return-total">${escapeHtml(T.total.replace('{count}', String(value.count)).replace('{amount}', money(value.cents)))}</div>`
      + `<div class="return-actions"><button class="btn" type="button" data-return-clear>${escapeHtml(T.clear)}</button>`
      + `<button class="btn primary" type="button" data-return-submit${state.busy || !state.draft.items.length ? ' disabled' : ''}>${escapeHtml(state.busy ? T.submitting : T.submit)}</button></div>`;
  };

  const renderEdit = () => {
    const product = state.product;
    if (!product) return `<div class="return-card"><p class="return-empty">${escapeHtml(T.empty)}</p><div class="return-actions"><button class="btn primary" type="button" data-return-scan>${escapeHtml(T.scan)}</button></div></div>`;
    const rows = Array.isArray(product.rows) ? product.rows.slice() : [];
    for (const [size, quantity] of state.entries) {
      if (quantity > 0 && !rows.some((row) => String(row.size) === String(size))) rows.push({ size, total: 0 });
    }
    const sizeRows = rows.map((row) => {
      const size = String(row.size);
      const stock = Number(row.total) || 0;
      const value = state.entries.get(size) || '';
      return `<label class="return-row"><span>${escapeHtml(size)} 码</span><span class="return-stock">${escapeHtml(T.stock)} ${stock} ${escapeHtml(T.itemUnit)}</span>`
        + `<input type="number" min="0" max="${stock}" step="1" inputmode="numeric" data-return-size="${escapeHtml(size)}" value="${escapeHtml(String(value))}" aria-label="${escapeHtml(size)} ${escapeHtml(T.quantity)}"></label>`;
    }).join('');
    return `<div class="return-card">`
      + `<div class="return-product-title">${escapeHtml(productTitle(product))}</div>${sizeRows || `<p class="return-empty">${escapeHtml(T.productMissing)}</p>`}`
      + `<label class="return-field"><span>${escapeHtml(T.amount)}</span><input type="text" inputmode="decimal" data-return-amount value="${escapeHtml(state.amount)}" aria-label="${escapeHtml(T.amount)}">`
      + `${cost() === null ? '' : `<button type="button" class="return-link" data-return-amount-reset${state.manual ? '' : ' hidden'}>${escapeHtml(T.amountReset)}</button>`}`
      + `<p class="return-hint" data-return-amount-hint${cost() !== null || String(state.amount).trim() ? ' hidden' : ''}>${escapeHtml(T.amountMissing)}</p></label>`
      + `<label class="return-field"><span>${escapeHtml(T.reason)}</span><textarea rows="2" maxlength="200" data-return-reason placeholder="${escapeHtml(T.reasonPlaceholder)}">${escapeHtml(state.reason || '')}</textarea></label>`
      + `<div class="return-actions"><button class="btn primary" type="button" data-return-save>${escapeHtml(T.save)}</button>`
      + `<button class="btn" type="button" data-return-save-scan>${escapeHtml(T.saveAndScan)}</button>`
      + `<button class="btn" type="button" data-return-cancel>${escapeHtml(T.backList)}</button></div></div>`;
  };

  const renderList = () => {
    if (!state.draft.items.length) return `<div class="return-card"><p class="return-empty">${escapeHtml(T.noItems)}</p></div>`;
    return `<div class="return-card">${state.draft.items.map((item) => `<div class="return-item">`
      + `<div class="return-item-main"><strong>${escapeHtml(itemTitle(item))}</strong>`
      + `<div class="return-item-sub">${item.entries.map((entry) => `${escapeHtml(entry.size)} 码 × ${escapeHtml(String(entry.quantity))}`).join(' · ')}`
      + `${item.amountCents !== null ? ` · ${escapeHtml(money(item.amountCents))} 元` : ''}`
      + `${item.returnReason ? ` · ${escapeHtml(item.returnReason)}` : ''}</div></div>`
      + `<div class="return-actions"><button class="btn" type="button" data-return-edit="${escapeHtml(item.productRecordId)}">${escapeHtml(T.edit)}</button>`
      + `<button class="btn" type="button" data-return-remove="${escapeHtml(item.productRecordId)}">${escapeHtml(T.remove)}</button></div></div>`).join('')}</div>`;
  };

  const renderBody = () => {
    const box = host.querySelector('[data-return-body]');
    if (!box) return;
    if (state.product) { box.innerHTML = renderEdit(); return; }
    if (state.tab === 'preview') { box.innerHTML = renderList(); return; }
    const current = state.draft.currentDraft;
    const currentHtml = current && current.product_record_id
      ? `<div class="return-card"><p>${escapeHtml(T.currentDraft)}</p><a class="return-link" href="/r/${encodeURIComponent(current.product_record_id)}?from=purchase_return">${escapeHtml(T.currentDraftLink)}</a></div>`
      : '';
    box.innerHTML = `${currentHtml}<div class="return-card"><p class="return-empty">${escapeHtml(T.empty)}</p>`
      + `<div class="return-actions"><button class="btn primary" type="button" data-return-scan>${escapeHtml(T.scan)}</button>`
      + `${state.draft.items.length ? `<button class="btn" type="button" data-return-tab="preview">${escapeHtml(T.tabPreview)}</button>` : ''}</div></div>`;
  };

  const render = () => {
    host.innerHTML = `<div class="return-head"><h1>${escapeHtml(T.title)}</h1><button class="btn primary" type="button" data-return-scan>${escapeHtml(T.scan)}</button></div>`
      + `<div class="return-tabs"><button class="return-tab${state.tab === 'adjust' ? ' active' : ''}" type="button" data-return-tab="adjust">${escapeHtml(T.tabAdjust)}</button>`
      + `<button class="return-tab${state.tab === 'preview' ? ' active' : ''}" type="button" data-return-tab="preview">${escapeHtml(T.tabPreview)}</button></div>`
      + `<div data-return-body></div><div class="return-bottom" data-return-bottom></div>`;
    renderBody();
    renderBottom();
  };

  const scan = async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      const scanned = await scanCodeRaw('purchase_return');
      const target = scanTargetUrl(scanned, 'purchase_return');
      const match = String(target || '').match(/\/r\/([^/?#]+)/);
      if (!match) throw new Error(T.productMissing);
      const result = await api.get(UI.api.product(decodeURIComponent(match[1])));
      const product = result && result.product;
      if (!product) throw new Error(T.productMissing);
      state.product = product;
      state.entries = new Map();
      state.amount = '';
      state.manual = false;
      state.reason = '';
      state.tab = 'adjust';
      renderBody();
      applyAuto();
    } catch (error) {
      const code = String(error && error.message || '');
      showErrorToast(code.includes('jssdk') || code.includes('scan_unsupported') ? T.scanUnsupported : (error && error.message) || T.scanFailed);
    } finally {
      state.busy = false;
    }
  };

  const startEdit = async (productRecordId) => {
    try {
      const result = await api.get(UI.api.product(productRecordId));
      const item = state.draft.items.find((row) => row.productRecordId === productRecordId);
      state.product = result && result.product;
      state.entries = new Map((item && item.entries || []).map((entry) => [String(entry.size), entry.quantity]));
      state.manual = Boolean(item && item.amountSource === 'manual');
      state.amount = item && item.amountCents !== null ? money(item.amountCents) : '';
      state.reason = item ? item.returnReason || '' : '';
      state.tab = 'adjust';
      renderBody();
      if (!state.manual) applyAuto();
      refreshAmountUi();
    } catch (error) { showErrorToast(describeError(error) || T.productMissing); }
  };

  const save = async () => {
    if (!state.product) return false;
    const list = entries();
    if (!list.length) { showErrorToast(T.itemInvalid); return false; }
    const amount = host.querySelector('[data-return-amount]');
    const reason = host.querySelector('[data-return-reason]');
    const payload = {
      productRecordId: state.product.productRecordId,
      number: state.product.number, itemNo: state.product.itemNo, color: state.product.color,
      supplierRecordId: state.product.supplierRecordId, supplierName: state.product.supplierName,
      stockTotal: (state.product.rows || []).reduce((sum, row) => sum + Number(row.total || 0), 0),
      entries: list, amountCents: parseCents(amount && amount.value), amountSource: state.manual ? 'manual' : 'auto',
      returnReason: String(reason && reason.value || ''),
    };
    state.busy = true;
    try {
      await api.post(UI.api.item, payload);
      state.product = null; state.entries = new Map(); state.reason = ''; state.manual = false;
      await load();
      showToast(T.save);
      return true;
    } catch (error) { showErrorToast(error && error.message || T.submitFailed); return false; }
    finally { state.busy = false; renderBottom(); }
  };

  if (!state.reason) state.reason = '';
  host.addEventListener('click', async (event) => {
    const target = event.target.closest ? event.target.closest('[data-return-scan],[data-return-tab],[data-return-save],[data-return-save-scan],[data-return-cancel],[data-return-edit],[data-return-remove],[data-return-clear],[data-return-submit],[data-return-amount-reset]') : null;
    if (!target) return;
    if (target.matches('[data-return-scan]')) { void scan(); return; }
    if (target.matches('[data-return-tab]')) { state.tab = target.getAttribute('data-return-tab'); state.product = null; renderBody(); return; }
    if (target.matches('[data-return-amount-reset]')) { state.manual = false; applyAuto(); return; }
    if (target.matches('[data-return-save]')) { await save(); return; }
    if (target.matches('[data-return-save-scan]')) { if (await save()) await scan(); return; }
    if (target.matches('[data-return-cancel]')) { state.product = null; state.entries = new Map(); renderBody(); return; }
    if (target.matches('[data-return-edit]')) { await startEdit(target.getAttribute('data-return-edit')); return; }
    if (target.matches('[data-return-remove]')) {
      await api.delete(`${UI.api.item}/${encodeURIComponent(target.getAttribute('data-return-remove'))}`).catch((error) => showErrorToast(error.message || T.submitFailed));
      await load(); return;
    }
    if (target.matches('[data-return-clear]')) {
      if (!window.confirm(T.confirmClear)) return;
      await api.post(UI.api.clear, {}).catch((error) => showErrorToast(error.message || T.submitFailed));
      await load(); return;
    }
    if (target.matches('[data-return-submit]')) {
      if (state.busy || !state.draft.items.length) return;
      state.busy = true; renderBottom();
      try {
        state.submitKey = state.submitKey || (window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now()));
        await api.post(UI.api.submit, { submitKey: state.submitKey });
        state.submitKey = ''; showToast(T.submitSuccess); await load();
      } catch (error) { showErrorToast(error && error.message || T.submitFailed); }
      finally { state.busy = false; renderBottom(); }
    }
  });
  host.addEventListener('input', (event) => {
    const size = event.target && event.target.getAttribute && event.target.getAttribute('data-return-size');
    if (size) {
      const value = Number(event.target.value);
      if (Number.isInteger(value) && value > 0) state.entries.set(String(size), value); else state.entries.delete(String(size));
      applyAuto();
      return;
    }
    if (event.target && event.target.matches && event.target.matches('[data-return-amount]')) {
      state.manual = true; state.amount = event.target.value; refreshAmountUi();
    }
  });
  load().catch((error) => { host.innerHTML = `<p class="return-empty">${escapeHtml(describeError(error) || T.submitFailed)}</p>`; });
  return { reload: load };
}
