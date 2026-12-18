/**
 * 2026-11-19：采购验收独立明细页。
 * 批次列表点「验收」跳到这里；本页只负责明细、数量合计、自定义尺码和提交。
 * 写入口仍是既有 POST /purchase/arrivals/accept，不新开写库路径。
 */
import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { describeError, showPageError } from '../../core/ui.js';
import { showToast } from '../shared/toast.js';
import {
  arrivalDocFieldHtml, updateArrivalDocHint, uploadArrivalDocuments,
  validateArrivalDocuments, arrivalSubmitLines, sampleChoiceProducts, compareArrivalProducts,
} from '../orders/acceptanceDoc.js';
import { openSampleChoiceModal } from '../orders/sampleChoice.js';
import { ensureProcurementAuth } from '../procurement/auth.js';
import { createCustomSizeModal, customSizeModalHtml } from '../procurement/customSizeModal.js';
import { customRowsError } from '../procurement/customSize.js';
import { createAcceptanceDraftStore, acceptanceDraftSnapshot } from './draft.js';
import { ARRIVAL_CONFIRM, ARRIVAL_FULL_API, ARRIVAL_FULL_TEXTS, ORDERS_TEXTS } from '../../config/orders.js';
import { ACCEPTANCE_CHAT } from '../../config/acceptanceChat.js';
import { pickChatImagesToInput } from '../orders/acceptanceChatPicker.js';

const fill = (text, values = {}) => String(text || '').replace(/\{(\w+)\}/g, (match, key) => (
  Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
));
const asQuantity = (value) => {
  const text = String(value ?? '').trim();
  if (text === '') return null;
  if (!/^\d+$/.test(text)) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : null;
};
const sizeText = (value) => String(value ?? '').trim();
const parseExpressFee = (value) => {
  const text = String(value ?? '').trim();
  if (!text) return { ok: true, value: 0 };
  const number = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(number) ? { ok: true, value: number } : { ok: false, value: 0 };
};

const groupRows = (rows) => {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.productId)) {
      groups.set(row.productId, {
        productId: row.productId,
        itemNo: row.itemNo,
        color: row.color,
        number: row.number,
        delisted: row.delisted === true,
        delistedLabel: row.delisted_label || '',
        rows: [],
      });
    }
    groups.get(row.productId).rows.push(row);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      rows: group.rows.slice().sort((left, right) => Number(left.size) - Number(right.size)),
    }))
    .sort(compareArrivalProducts);
};

const groupLabel = (group) => {
  const label = [group.itemNo, group.color].filter(Boolean).join(' · ')
    || group.number || ARRIVAL_FULL_TEXTS.detailGroupUnknown;
  return group.delisted ? label + '（' + (group.delistedLabel || '已下架') + '）' : label;
};

const rowHtml = (row) => {
  const label = escapeHtml(sizeText(row.size));
  const actual = row.actual == null ? '' : String(row.actual);
  const stepper = '<div class="pr-stepper">'
    + '<button type="button" data-action="arrival-step" data-delta="-1" data-row-uid="' + escapeHtml(row.uid) + '">−</button>'
    + '<input class="pr-qty line-actual" data-field="arrival-actual" data-row-uid="' + escapeHtml(row.uid) + '"'
    + ' inputmode="numeric" value="' + escapeHtml(actual) + '" aria-label="' + escapeHtml(ARRIVAL_FULL_TEXTS.actualQuantityLabel) + '">'
    + '<button type="button" data-action="arrival-step" data-delta="1" data-row-uid="' + escapeHtml(row.uid) + '">+</button>'
    + '</div>';
  // 2026-12-18：弹窗保存后的自定义尺码和普通尺码同一套行样式（大号尺码 + 应到 + stepper）；
  // 不再出现被窄屏挤扁的「尺码输入框」。删除沿用采购的自定义尺码小圆 ×。
  const remove = row.custom
    ? '<button type="button" class="pr-custom-size-remove" data-remove-size="' + escapeHtml(row.uid) + '"'
      + ' aria-label="' + escapeHtml(ARRIVAL_FULL_TEXTS.customSizeRemove) + '">×</button>'
    : '';
  return '<div class="pr-size-row arrival-size-row" data-row-uid="' + escapeHtml(row.uid) + '">'
    + '<div class="pr-size-row-head"><div class="pr-size">' + label + '</div>'
    + '<small class="arrival-declared">' + escapeHtml(fill(ARRIVAL_FULL_TEXTS.summaryExpected, { count: row.declared })) + '</small>'
    + remove + '</div>'
    + stepper
    + '</div>';
};

const productsHtml = (groups, checkedProducts = new Set()) => groups.map((group) => {
  const rows = group.rows.map(rowHtml).join('');
  const checked = checkedProducts.has(group.productId);
  return '<section class="pr-group arrival-product' + (checked ? ' is-checked' : '') + '" data-product-id="' + escapeHtml(group.productId) + '">'
    + '<div class="pr-group-head"><div class="arrival-title-wrap">'
    + '<label class="arrival-verify"><input type="checkbox" data-arrival-verify="' + escapeHtml(group.productId) + '"'
    + ' aria-label="' + escapeHtml(ARRIVAL_FULL_TEXTS.checkedLabel) + '"' + (checked ? ' checked' : '') + '></label>'
    + '<h2 class="pr-group-name">' + escapeHtml(groupLabel(group)) + '</h2></div>'
    + '<button class="btn small" type="button" data-add-size="' + escapeHtml(group.productId) + '">'
    + escapeHtml(ARRIVAL_FULL_TEXTS.addSize) + '</button></div>'
    + '<div class="pr-size-grid" data-view="arrival-size-rows">' + rows + '</div></section>';
}).join('');

const previewStatusOf = (row) => {
  const declared = Math.max(0, Number(row?.declared) || 0);
  const arrived = Math.max(0, Number(row?.actual) || 0);
  if (row?.custom) return { key: 'extra', expected: 0, actual: 0, extra: arrived };
  if (arrived > declared) return { key: 'extra', expected: declared, actual: declared, extra: arrived - declared };
  if (arrived < declared) return { key: 'short', expected: declared, actual: arrived, extra: 0 };
  return { key: 'match', expected: declared, actual: arrived, extra: 0 };
};

const previewRowHtml = (row) => {
  const status = previewStatusOf(row);
  const size = sizeText(row.size);
  const name = row.custom ? (size ? size + ' · ' + ARRIVAL_FULL_TEXTS.previewCustom : ARRIVAL_FULL_TEXTS.previewCustom) : size;
  const label = { match: ARRIVAL_FULL_TEXTS.previewMatch, short: ARRIVAL_FULL_TEXTS.previewShort, extra: ARRIVAL_FULL_TEXTS.previewExtra }[status.key];
  return '<div class="arrival-preview-row is-' + status.key + '" data-preview-status="' + status.key + '">'
    + '<div class="arrival-preview-line"><b>' + escapeHtml(name) + '</b><span class="arrival-preview-tag">' + escapeHtml(label) + '</span></div>'
    + '<div class="arrival-preview-meta"><span>' + escapeHtml(fill(ARRIVAL_FULL_TEXTS.previewExpected, { count: status.expected })) + '</span>'
    + '<span>' + escapeHtml(fill(ARRIVAL_FULL_TEXTS.previewActual, { count: status.actual })) + '</span>'
    + '<span>' + escapeHtml(fill(ARRIVAL_FULL_TEXTS.previewExtraCount, { count: status.extra })) + '</span></div>'
    + '</div>';
};

const previewHtml = (groups) => (groups.length ? groups.map((group) => '<section class="arrival-preview-group" data-product-id="' + escapeHtml(group.productId) + '">'
  + '<h2 class="pr-group-name">' + escapeHtml(groupLabel(group)) + '</h2>'
  + group.rows.map(previewRowHtml).join('')
  + '</section>').join('') : '<p class="empty">' + escapeHtml(ARRIVAL_FULL_TEXTS.previewEmpty) + '</p>');

const shellHtml = () => '<div class="pr-sticky-head arrival-sticky-head">'
  + '<nav class="pr-tabs arrival-tabs" role="tablist" aria-label="' + escapeHtml(ARRIVAL_FULL_TEXTS.acceptanceTabsLabel) + '">'
  + '<button class="pr-tab active" type="button" role="tab" aria-selected="true" data-arrival-tab="accept">' + escapeHtml(ARRIVAL_FULL_TEXTS.acceptanceTab) + '</button>'
  + '<button class="pr-tab" type="button" role="tab" aria-selected="false" data-arrival-tab="preview">' + escapeHtml(ARRIVAL_FULL_TEXTS.previewTab) + '</button>'
  + '</nav>'
  + '<section class="arrival-summary" data-view="arrival-summary" aria-live="polite"></section>'
  + '<section class="arrival-summary" data-view="arrival-preview-summary" aria-live="polite" hidden></section>'
  + '</div>'
  + '<div data-view="arrival-panel-accept">'
  + '<div data-view="arrival-products"></div>'
  + '<form class="arrival-detail-form" data-arrival-form>'
  + '<label class="form-field">' + escapeHtml(ORDERS_TEXTS.arrivalAmount)
  + '<input data-field="arrival-amount" type="text" inputmode="decimal" required aria-required="true" placeholder="'
  + escapeHtml(ARRIVAL_CONFIRM.amountPlaceholder) + '"></label>'
  + '<p class="arrival-amount-hint" data-view="arrival-amount-hint" hidden></p>'
  + '<label class="form-field">' + escapeHtml(ARRIVAL_FULL_TEXTS.expressFeeLabel)
  + '<input data-field="arrival-express-fee" type="text" inputmode="numeric" pattern="[0-9]*" placeholder="0"></label>'
  + arrivalDocFieldHtml({
    escapeHtml, label: ARRIVAL_FULL_TEXTS.acceptanceDocLabel, hint: ARRIVAL_FULL_TEXTS.acceptanceDocHint,
    albumButtonLabel: ARRIVAL_FULL_TEXTS.acceptanceDocAlbumButton,
    chatButtonLabel: ACCEPTANCE_CHAT.texts.button,
  })
  + '</form>'
  + '</div>'
  + '<div data-view="arrival-panel-preview" hidden>'
  + '<div data-view="arrival-preview-body"></div>'
  + '</div>'
  + '<div class="pr-bottom" data-view="arrival-bottom"><div class="pr-bottom-inner">'
  + '<div class="pr-picked"><span>' + escapeHtml(ARRIVAL_FULL_TEXTS.bottomArrival) + '</span>'
  + '<b data-view="arrival-total">0 双</b></div>'
  + '<button class="pr-submit" type="button" data-view="arrival-submit">' + escapeHtml(ORDERS_TEXTS.arrivalSubmit) + '</button>'
  + '</div></div>'
  + customSizeModalHtml({ texts: ARRIVAL_FULL_TEXTS });

export function mountPurchaseAcceptanceDetail(host) {
  if (!host) return undefined;
  const params = new URLSearchParams(window.location.search);
  const batchNo = String(params.get('batchNo') || '').trim();
  const supplierRecordId = String(params.get('supplierRecordId') || '').trim();
  const supplierName = String(params.get('supplierName') || '').trim();
  const state = { host, batchNo, supplierRecordId, supplierName, rows: [], submitting: false, activeTab: 'accept', checkedProducts: new Set(), draftCleared: false };
  let draftStore = null;
  let draftSaveTimer = null;
  let sizeModal = null;

  const groups = () => groupRows(state.rows);
  const totalsOf = () => {
    let expected = 0;
    let actual = 0;
    let extra = 0;
    let amount = 0;
    for (const row of state.rows) {
      const quantity = Number(row.actual || 0);
      amount += quantity * (Number(row.cost) || 0);
      if (row.custom) {
        extra += quantity;
      } else {
        const declared = Number(row.declared || 0);
        expected += declared;
        actual += Math.min(quantity, declared);
        extra += Math.max(0, quantity - declared);
      }
    }
    return { expected, actual, extra, arrival: actual + extra, amount };
  };
  const summaryHtmlOf = (totals) => [
    fill(ARRIVAL_FULL_TEXTS.summaryExpected, { count: totals.expected }),
    fill(ARRIVAL_FULL_TEXTS.summaryActual, { count: totals.actual }),
    fill(ARRIVAL_FULL_TEXTS.summaryExtra, { count: totals.extra }),
    // 2026-12-14：验收摘要追加金额 = Σ(实到数量 × 货品成本)。
    fill(ARRIVAL_FULL_TEXTS.summaryAmount || '', {
      amount: (Number(totals.amount) || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    }),
  ].map((text) => '<span>' + escapeHtml(text) + '</span>').join(' / ');
  const renderPreview = () => {
    const totals = totalsOf();
    const body = host.querySelector('[data-view="arrival-preview-body"]');
    if (body) body.innerHTML = previewHtml(groups());
    const summary = host.querySelector('[data-view="arrival-preview-summary"]');
    if (summary) summary.innerHTML = summaryHtmlOf(totals);
  };
  const renderSummary = () => {
    const totals = totalsOf();
    const box = host.querySelector('[data-view="arrival-summary"]');
    if (box) box.innerHTML = summaryHtmlOf(totals);
    const total = host.querySelector('[data-view="arrival-total"]');
    if (total) total.textContent = fill(ARRIVAL_FULL_TEXTS.arrivalTotalUnit, { count: totals.arrival });
    renderPreview();
    scheduleDraftSave();
  };
  const renderProducts = () => {
    const box = host.querySelector('[data-view="arrival-products"]');
    if (box) box.innerHTML = productsHtml(groups(), state.checkedProducts);
    renderSummary();
  };
  const applyTab = (tab) => {
    state.activeTab = tab === 'preview' ? 'preview' : 'accept';
    for (const button of host.querySelectorAll('[data-arrival-tab]')) {
      const active = button.dataset.arrivalTab === state.activeTab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    const acceptPanel = host.querySelector('[data-view="arrival-panel-accept"]');
    const previewPanel = host.querySelector('[data-view="arrival-panel-preview"]');
    const acceptSummary = host.querySelector('[data-view="arrival-summary"]');
    const previewSummary = host.querySelector('[data-view="arrival-preview-summary"]');
    const bottom = host.querySelector('[data-view="arrival-bottom"]');
    if (acceptPanel) acceptPanel.hidden = state.activeTab !== 'accept';
    if (previewPanel) previewPanel.hidden = state.activeTab !== 'preview';
    if (acceptSummary) acceptSummary.hidden = state.activeTab !== 'accept';
    if (previewSummary) previewSummary.hidden = state.activeTab !== 'preview';
    if (bottom) bottom.hidden = state.activeTab !== 'accept';
    if (state.activeTab === 'preview') renderPreview();
    scheduleDraftSave();
  };
  const rowOf = (uid) => state.rows.find((row) => row.uid === uid);
  const updateActual = (uid, value) => {
    const row = rowOf(uid);
    if (!row) return;
    if (String(value).trim() === '') {
      row.actual = null;
    } else {
      const parsed = asQuantity(value);
      if (parsed == null) return;
      row.actual = parsed;
    }
    renderSummary();
  };
  const openCustomSizeModal = (productId) => {
    const parent = state.rows.find((row) => row.productId === productId);
    if (!parent || !sizeModal) return;
    sizeModal.open(productId, (recordId, rows) => {
      const existingCustomSizes = state.rows
        .filter((row) => row.custom && row.productId === recordId)
        .map((row) => sizeText(row.size));
      const error = customRowsError({
        group: {},
        draft: { customSizes: { [recordId]: existingCustomSizes } },
        recordId,
        rows,
        store: { customSizesOf: (draft, id) => draft?.customSizes?.[id] || [] },
      });
      if (error) {
        return { error: error === 'duplicate'
          ? ARRIVAL_FULL_TEXTS.customSizeDuplicate
          : (error === 'required' ? ARRIVAL_FULL_TEXTS.customSizeRequired : ARRIVAL_FULL_TEXTS.customSizeInvalid) };
      }
      for (const inputRow of rows) {
        const size = sizeText(inputRow.size);
        const quantity = Number(inputRow.quantity);
        const existing = state.rows.find((row) => row.productId === recordId && sizeText(row.size) === size);
        if (existing) {
          // 同采购口径：填到已有标准尺码 ⇒ 并回那一行（不新增重复行）。
          existing.actual = quantity;
        } else {
          state.rows.push({
            uid: 'custom_' + crypto.randomUUID(),
            productId: recordId,
            product_record_id: recordId,
            itemNo: parent.itemNo,
            color: parent.color,
            number: parent.number,
            size,
            declared: 0,
            actual: quantity,
            cost: Number(parent.cost) || 0,
            custom: true,
            needsSampleChoice: parent.needsSampleChoice,
          });
        }
      }
      renderProducts();
      return {};
    });
  };
  const removeSize = (uid) => {
    const row = rowOf(uid);
    if (!row?.custom) return;
    state.rows = state.rows.filter((item) => item.uid !== uid);
    renderProducts();
  };
  const collectActuals = () => {
    const actuals = {};
    for (const input of host.querySelectorAll('[data-field="arrival-actual"]')) {
      const row = rowOf(input.dataset.rowUid);
      if (!row) continue;
      actuals[row.productId + '|' + sizeText(row.size)] = String(input.value ?? '').trim();
    }
    return actuals;
  };
  const validateRows = () => {
    const seen = new Set();
    for (const row of state.rows) {
      const size = sizeText(row.size);
      if (!/^[1-9]\d*$/.test(size)) {
        showPageError(ARRIVAL_FULL_TEXTS.customSizeInvalid);
        return null;
      }
      const key = row.productId + '|' + size;
      if (seen.has(key)) {
        showPageError(ARRIVAL_FULL_TEXTS.duplicateSize);
        return null;
      }
      seen.add(key);
    }
    return true;
  };

  const amountInputOf = () => host.querySelector('[data-field="arrival-amount"]');
  const expressFeeInputOf = () => host.querySelector('[data-field="arrival-express-fee"]');
  const amountHintOf = () => host.querySelector('[data-view="arrival-amount-hint"]');
  const clearAmountHint = () => {
    const hint = amountHintOf();
    if (hint) { hint.textContent = ''; hint.hidden = true; }
  };

  const saveDraftNow = () => {
    if (!draftStore || state.draftCleared) return;
    draftSaveTimer = null;
    draftStore.save(acceptanceDraftSnapshot({
      rows: state.rows,
      checkedProducts: state.checkedProducts,
      amount: amountInputOf()?.value || '',
      expressFee: expressFeeInputOf()?.value || '',
      activeTab: state.activeTab,
    }));
  };
  const scheduleDraftSave = () => {
    if (!draftStore) return;
    if (draftSaveTimer) clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(saveDraftNow, 150);
  };
  const restoreDraftRows = (saved) => {
    if (!saved) return;
    for (const row of state.rows) {
      if (row.custom) continue;
      const key = row.productId + '|' + sizeText(row.size);
      if (!Object.prototype.hasOwnProperty.call(saved.actuals || {}, key)) continue;
      const value = String(saved.actuals[key] ?? '').trim();
      row.actual = value === '' ? null : asQuantity(value);
    }
    for (const [index, item] of (saved.customRows || []).entries()) {
      const parent = state.rows.find((row) => row.productId === item.productId && !row.custom);
      const size = sizeText(item.size);
      if (!parent || !size) continue;
      if (state.rows.some((row) => row.custom && row.productId === parent.productId && sizeText(row.size) === size)) continue;
      state.rows.push({
        uid: 'custom_restored_' + index + '_' + crypto.randomUUID(),
        productId: parent.productId,
        product_record_id: parent.productId,
        itemNo: parent.itemNo,
        color: parent.color,
        number: parent.number,
        size,
        declared: 0,
        actual: asQuantity(item.actual) ?? 1,
        custom: true,
        needsSampleChoice: parent.needsSampleChoice,
      });
    }
    state.checkedProducts = new Set((saved.checkedProducts || []).filter(Boolean));
  };
  const applyDraftToDom = (saved) => {
    if (!saved) return;
    const amount = amountInputOf();
    if (amount && saved.amount != null) amount.value = String(saved.amount);
    const expressFee = expressFeeInputOf();
    if (expressFee && saved.expressFee != null) expressFee.value = String(saved.expressFee);
    if (saved.activeTab === 'preview') applyTab('preview');
  };
  const submitButtonOf = () => host.querySelector('[data-view="arrival-submit"]');
  const setSubmitBusy = (busy, text = ARRIVAL_FULL_TEXTS.submitting) => {
    const button = submitButtonOf();
    if (!button) return;
    if (busy) button.disabled = true;
    else button.disabled = false;
    button.textContent = busy ? text : ORDERS_TEXTS.arrivalSubmit;
  };

  const submit = async () => {
    if (state.submitting) return;
    state.submitting = true;
    showPageError('');
    clearAmountHint();
    setSubmitBusy(true, ARRIVAL_FULL_TEXTS.submitting);
    const finish = (message = '', { toast = false } = {}) => {
      state.submitting = false;
      setSubmitBusy(false);
      if (!message) return;
      if (toast) showToast(message, { durationMs: 6000 });
      else showPageError(message);
    };

    const form = host.querySelector('[data-arrival-form]');
    const amountInput = amountInputOf();
    const amount = Number(String(amountInput?.value || '').replace(/[¥,，\s]/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) {
      const hint = amountHintOf();
      if (hint) { hint.textContent = ARRIVAL_FULL_TEXTS.amountRequired; hint.hidden = false; }
      amountInput?.focus();
      amountInput?.reportValidity?.();
      finish();
      return;
    }
    const expressFeeResult = parseExpressFee(expressFeeInputOf()?.value);
    if (!expressFeeResult.ok) { finish(ARRIVAL_FULL_TEXTS.expressFeeInvalid); expressFeeInputOf()?.focus(); return; }
    const docs = validateArrivalDocuments(form, ARRIVAL_FULL_TEXTS);
    if (!docs.ok) { finish(); return; }
    if (!validateRows()) { finish(); return; }
    const built = arrivalSubmitLines({ rows: state.rows, actuals: collectActuals() });
    if (!built.ok) {
      finish(built.reason === 'actual_missing'
        ? ARRIVAL_FULL_TEXTS.actualQuantityRequired : ARRIVAL_FULL_TEXTS.sizeInvalid);
      return;
    }
    if (!built.lines.length) {
      finish(ARRIVAL_FULL_TEXTS.noArrivalLines);
      return;
    }
    const products = sampleChoiceProducts({ rows: state.rows, lines: built.lines });
    let sampleChoices = {};
    if (products.length) {
      sampleChoices = await openSampleChoiceModal({ products, texts: ARRIVAL_FULL_TEXTS, escapeHtml });
      if (!sampleChoices) { finish(); return; }
    }
    setSubmitBusy(true, ARRIVAL_FULL_TEXTS.uploading);
    const uploaded = await uploadArrivalDocuments({
      api, endpoint: ARRIVAL_FULL_API.acceptanceDoc, files: docs.files, texts: ARRIVAL_FULL_TEXTS,
    });
    if (!uploaded.ok) {
      finish(uploaded.error);
      return;
    }
    setSubmitBusy(true, ARRIVAL_FULL_TEXTS.submitting);
    try {
      const result = await api.post(ARRIVAL_FULL_API.accept, {
        batchNo: state.batchNo,
        supplierRecordId: state.supplierRecordId,
        actualAmount: String(amount),
        expressFee: expressFeeResult.value,
        lines: built.lines,
        counterpartyDocuments: uploaded.documents || [],
        sampleChoices,
      });
      if (!result?.redirect_url) throw new Error(ARRIVAL_FULL_TEXTS.redirectMissing);
      state.draftCleared = true;
      if (draftSaveTimer) clearTimeout(draftSaveTimer);
      draftStore?.clear();
      window.location.assign(result.redirect_url);
    } catch (error) {
      const message = describeError(error) || ARRIVAL_FULL_TEXTS.acceptFailed;
      finish(message, { toast: true });
    }
  };

  const load = async () => {
    if (!batchNo) {
      showPageError(ARRIVAL_FULL_TEXTS.batchMissing);
      return;
    }
    host.innerHTML = '<p class="empty">' + escapeHtml(ARRIVAL_FULL_TEXTS.detailLoading || '正在读取验收明细…') + '</p>';
    try {
      const user = await ensureProcurementAuth();
      if (!user) return;
      const openId = String(user.open_id || '').trim();
      if (!openId) {
        showPageError(ARRIVAL_FULL_TEXTS.detailLoadFailed);
        return;
      }
      draftStore = createAcceptanceDraftStore({ openId, batchNo, supplierRecordId });
      const query = new URLSearchParams({ batchNo });
      if (supplierRecordId) query.set('supplierRecordId', supplierRecordId);
      const data = await api.get(ARRIVAL_FULL_API.detail + '?' + query.toString());
      const rows = (Array.isArray(data?.rows) ? data.rows : []).map((input, index) => ({
        uid: 'original_' + index,
        productId: String(input.product_record_id || '').trim(),
        product_record_id: String(input.product_record_id || '').trim(),
        itemNo: String(input.item_no || '').trim(),
        color: String(input.color || '').trim(),
        number: String(input.number || '').trim(),
        size: String(input.size ?? ''),
        declared: Number(input.quantity || 0),
        actual: Number(input.quantity || 0),
        cost: Number(input.cost) || 0,
        custom: false,
        needsSampleChoice: input.needs_sample_choice === true,
        hasStock: input.has_stock === true,
        hasSample: input.has_sample === true,
      })).filter((row) => row.productId);
      state.rows = rows;
      const savedDraft = draftStore?.load();
      restoreDraftRows(savedDraft);
      host.innerHTML = shellHtml();
      sizeModal = createCustomSizeModal({ host, config: { texts: ARRIVAL_FULL_TEXTS } });
      renderProducts();
      applyDraftToDom(savedDraft);
      // 刷新/关闭前把 150ms 内的最后一次输入也落盘（否则刚改完就刷新会丢）。
      window.addEventListener('pagehide', saveDraftNow);
      host.addEventListener('input', (event) => {
        const amountInput = event.target.closest?.('[data-field="arrival-amount"]');
        if (amountInput) {
          const hint = host.querySelector('[data-view="arrival-amount-hint"]');
          if (hint) { hint.textContent = ''; hint.hidden = true; }
          scheduleDraftSave();
        }
        if (event.target.closest?.('[data-field="arrival-express-fee"]')) scheduleDraftSave();
        const input = event.target.closest?.('[data-field="arrival-actual"]');
        if (input) updateActual(input.dataset.rowUid, input.value);
        if (event.target.closest?.('[data-field="arrival-doc"]')) {
          updateArrivalDocHint(event.target, ARRIVAL_FULL_TEXTS);
        }
      });
      host.addEventListener('change', (event) => {
        const box = event.target.closest?.('[data-arrival-verify]');
        if (!box) return;
        const productId = box.dataset.arrivalVerify;
        if (box.checked) state.checkedProducts.add(productId);
        else state.checkedProducts.delete(productId);
        box.closest('.arrival-product')?.classList.toggle('is-checked', box.checked);
        scheduleDraftSave();
      });
      host.addEventListener('click', (event) => {
        const chatPick = event.target.closest?.('[data-chat-doc-pick]');
        if (chatPick) {
          const docInput = host.querySelector('[data-field="arrival-doc"]');
          void pickChatImagesToInput({
            input: docInput,
            button: chatPick,
            notify: (message) => showToast(message, { durationMs: 6000 }),
          });
          return;
        }
        const tabButton = event.target.closest?.('[data-arrival-tab]');
        if (tabButton) { applyTab(tabButton.dataset.arrivalTab); return; }
        const add = event.target.closest?.('[data-add-size]');
        if (add) { openCustomSizeModal(add.dataset.addSize); return; }
        const remove = event.target.closest?.('[data-remove-size]');
        if (remove) { removeSize(remove.dataset.removeSize); return; }
        const step = event.target.closest?.('[data-action="arrival-step"]');
        if (step) {
          const row = rowOf(step.dataset.rowUid);
          if (!row) return;
          const current = Number(row.actual || 0);
          const next = Math.max(0, current + Number(step.dataset.delta || 0));
          row.actual = next;
          const input = host.querySelector('[data-field="arrival-actual"][data-row-uid="' + row.uid + '"]');
          if (input) input.value = String(next);
          renderSummary();
          return;
        }
        if (event.target.closest?.('[data-view="arrival-submit"]')) void submit();
      });
    } catch (error) {
      showPageError(error?.message || ARRIVAL_FULL_TEXTS.detailLoadFailed);
    }
  };

  void load();
  return { reload: load };
}
