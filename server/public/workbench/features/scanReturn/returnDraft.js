import { createAutoSave } from '../../core/autoSave.js';

const jsonOf = (text) => {
  try { return JSON.parse(text || '{}'); } catch { return {}; }
};
const timeOf = (savedAt, template) => {
  if (!savedAt) return '';
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  return String(template || '').replace('{time}', time);
};

/** 退货扫码当前页：数量 / 金额自动保存到现有 scan_sessions。 */
export const mountReturnDraftAutoSave = () => {
  const form = document.querySelector('[data-view="purchase-return"]');
  if (!form) return null;
  const dataEl = document.querySelector('[data-return-draft]');
  const statusEl = document.querySelector('[data-return-draft-status]');
  const url = String(form.getAttribute('data-return-draft-url') || '');
  if (!dataEl || !url) return null;

  const version = Number(form.getAttribute('data-draft-version')) || 1;
  const prefix = String(form.getAttribute('data-return-qty-prefix') || '');
  const amountField = String(form.getAttribute('data-amount-field') || '');
  const reasonField = String(form.getAttribute('data-return-reason-field') || '');
  const productRecordId = String(form.getAttribute('data-return-product') || '');
  const labels = {
    saving: form.getAttribute('data-draft-saving') || '',
    saved: form.getAttribute('data-draft-saved') || '',
    savedAt: form.getAttribute('data-draft-saved-at') || '',
    unsaved: form.getAttribute('data-draft-unsaved') || '',
    error: form.getAttribute('data-draft-error') || '',
  };
  const inputs = () => Array.from(form.querySelectorAll('input[name^="' + prefix + '"]'));
  const amountInput = () => (amountField ? form.querySelector('input[name="' + amountField + '"]') : null);
  const reasonInput = () => (reasonField ? form.querySelector('[name="' + reasonField + '"]') : null);
  const readAmount = () => {
    const input = amountInput();
    const text = String((input && input.value) || '').replace(/[^0-9.]/g, '');
    if (text === '') return null;
    const value = Number(text);
    return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
  };
  const costAmount = () => {
    const input = amountInput();
    const raw = String((input && input.getAttribute('data-product-cost')) || '').trim();
    if (raw === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  };
  const amountHint = form.querySelector('[data-return-amount-hint]');
  const amountReset = form.querySelector('[data-return-amount-reset]');
  let manualAmount = false;
  let settingAmount = false;
  const formatCents = (cents) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));
  const autoAmountCents = () => {
    const cost = costAmount();
    if (cost === null) return null;
    const quantity = inputs().reduce((sum, input) => {
      const value = Number(input.value);
      return sum + (Number.isInteger(value) && value > 0 ? value : 0);
    }, 0);
    return Math.round(cost * 100) * quantity;
  };
  const syncAmountUi = () => {
    if (amountHint) amountHint.hidden = costAmount() !== null || String((amountInput() && amountInput().value) || '').trim() !== '';
    if (amountReset) amountReset.hidden = !manualAmount || costAmount() === null;
  };
  const setAmountText = (text) => {
    const input = amountInput();
    if (!input || input.value === text) return;
    settingAmount = true;
    input.value = text;
    settingAmount = false;
  };
  const applyAutoAmount = () => {
    if (manualAmount) return;
    const cents = autoAmountCents();
    setAmountText(cents === null ? '' : formatCents(cents));
    syncAmountUi();
  };
  const snapshot = () => {
    const entries = inputs().map((input) => ({
      size: Number(String(input.name || '').slice(prefix.length)),
      quantity: Number(input.value),
    })).filter((entry) => Number.isInteger(entry.size) && entry.size > 0
      && Number.isInteger(entry.quantity) && entry.quantity > 0);
    const reasonEl = reasonInput();
    return {
      version, product_record_id: productRecordId, entries, amount_cents: readAmount(),
      amount_source: manualAmount ? 'manual' : 'auto',
      return_reason: String((reasonEl && reasonEl.value) || '').slice(0, 200),
    };
  };
  const showStatus = (status, detail = {}) => {
    if (!statusEl) return;
    let text = '';
    if (status === 'saving') text = labels.saving;
    else if (status === 'saved') text = detail.savedAt ? timeOf(detail.savedAt, labels.savedAt) : labels.saved;
    else if (status === 'error') text = labels.error;
    else if (status === 'pending') text = labels.unsaved;
    statusEl.dataset.draftStatus = status;
    statusEl.textContent = text;
  };

  let autoSave = null;
  const restore = () => {
    const draft = jsonOf(dataEl.getAttribute('data-json'));
    if (!draft || String(draft.product_record_id || '') !== productRecordId) return;
    for (const entry of Array.isArray(draft.entries) ? draft.entries : []) {
      const input = form.querySelector('input[name="' + prefix + String(entry.size) + '"]');
      if (!input) continue;
      input.value = String(entry.quantity);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const savedCents = Number.isInteger(draft.amount_cents) ? draft.amount_cents : null;
    manualAmount = draft.amount_source === 'manual'
      || (!draft.amount_source && savedCents !== null);
    if (manualAmount) {
      if (savedCents !== null) setAmountText(formatCents(savedCents));
    } else {
      const auto = autoAmountCents();
      if (auto !== null) setAmountText(formatCents(auto));
      else if (savedCents !== null) setAmountText(formatCents(savedCents));
    }
    if (typeof draft.return_reason === 'string') {
      const input = reasonInput();
      if (input) input.value = draft.return_reason;
    }
    syncAmountUi();
    if (draft.saved_at) showStatus('saved', { savedAt: draft.saved_at });
  };

  const save = async (snap, { keepalive = false } = {}) => {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      keepalive,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snap),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.success === false) throw new Error(body.error || 'return_draft_save_failed');
    return { savedAt: String(body.savedAt || '') };
  };

  autoSave = createAutoSave({
    snapshot,
    save,
    onStatus: showStatus,
    debounceMs: Number(form.getAttribute('data-draft-debounce')) || 1000,
    maxWaitMs: Number(form.getAttribute('data-draft-max-wait')) || 5000,
  });
  restore();
  syncAmountUi();
  const onFieldChange = (event) => {
    const target = event.target;
    if (target && target === amountInput()) {
      if (!settingAmount) manualAmount = true;
      syncAmountUi();
    } else if (target && inputs().some((input) => input === target) && !manualAmount) {
      applyAutoAmount();
    }
    autoSave.schedule();
  };
  form.addEventListener('input', onFieldChange);
  form.addEventListener('change', onFieldChange);
  form.addEventListener('click', (event) => {
    const button = event.target && event.target.closest ? event.target.closest('[data-return-amount-reset]') : null;
    if (!button) return;
    manualAmount = false;
    applyAutoAmount();
    syncAmountUi();
    autoSave.schedule();
  });
  form.addEventListener('submit', (event) => {
    // 校验失败时提交反馈脚本会 preventDefault；那一次不要停掉草稿，让她改完还能自动存。
    if (event.defaultPrevented) return;
    autoSave.cancel();
    autoSave.dispose();
  });
  return autoSave;
};
