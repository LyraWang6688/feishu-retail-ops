import { showLoginButton } from '../../core/auth.js'; import { ensureProcurementAuth } from './auth.js';
import { describeError } from '../../core/ui.js';
import { PROCUREMENT_UI as config } from '../../config/procurement.js';
import { createApi } from './api.js';
import { createDraftStore } from './store.js';
import { shellHtml, errorHtml, emptyHtml } from './render.js';
import { createReplenishPanel } from './replenish.js';
import { createNewProductsPanel } from './newProducts.js';
import { createSubmitController, costMapOf } from './submit.js';
import { createRefresher } from './refresh.js';
import { addCustomSizesRespectingStandard, customSizeErrorMessage, customRowsError, sizesOfGroup } from './customSize.js';
import { restoreProcurementDraft, startProcurementDraftAutoSave, createDraftMarker } from './draftController.js';
import { saveDraftFromClick, clearDraftFromClick, submitDraftFromClick } from './draftActions.js';
import { createCustomSizeModal } from './customSizeModal.js';
import { pendingListHtml, supplierNameMap } from './pending.js';
import { createProcurementSearch, scrollGroupBelowHeader, highlightGroup } from './search.js';
import { createModifyController } from './modify.js'; import { createDeleteController } from './deleteBatch.js';
import { createSubmittedController } from './submitted.js';
import { createManualController } from './manual.js';
import { buildSuggestedBody, suggestedHtml, rangeBarHtml } from './suggested.js'; import { installSuggestedMotion } from './suggestedMotion.js';
import { metaOf as metaOfState, spotSoldOf as spotSoldOfState, syncRow as syncRowState, quantityInput } from './rowHelpers.js';
import { displayBodyOf, handleTodayClick } from './todaySales.js';
const DATA_TABS = ['replenish', 'new']; const TABS = ['suggested', 'pending'];
export function mountProcurementPage(host) {
  if (!host) return undefined;
  host.innerHTML = shellHtml(config);
  const remote = createApi(config); const panels = { replenish: createReplenishPanel(config), new: createNewProductsPanel(config) };
  const state = { tab: 'suggested', bodies: {}, manualGroups: [], errors: {}, loadedAt: {}, supplierId: '', todayOnly: false, submitted: [], submittedTotal: 0, submittedExpanded: new Set(), submittedDetailLoading: new Set(), submittedListLoading: false, costById: new Map() };
  let store = null; let draft = null; let autoSave = null; let manual = null;
  const submitCtl = createSubmitController({ config, api: remote, getStore: () => store, getCost: (id) => state.costById.get(String(id)) || 0 }); const modal = createCustomSizeModal({ host, config });
  let submittedCtl = null; const panelEl = (tab) => host.querySelector('[data-pr-panel="' + tab + '"]'); const rangeHost = host.querySelector('[data-pr-range-host]'); const rangeRow = host.querySelector('[data-pr-range-row]'); const queryRow = host.querySelector('.pr-query-row'); const setDraft = (next) => { draft = next; submitCtl.renderBottom(host, draft, { canClear: !modifyCtl?.active?.() }); };
  const markDirty = createDraftMarker({ getStore: () => store, getAutoSave: () => autoSave });
  const currentFilterIds = () => new Set([...DATA_TABS.flatMap((tab) => (state.bodies[tab]?.groups || []).map((group) => String(group.productRecordId))), ...(manual?.ids() || [])]);
  const mergedBody = () => buildSuggestedBody({ replenishBody: state.bodies.replenish, newBody: state.bodies.new, config }); const displayBody = () => displayBodyOf({ todayOnly: state.todayOnly, replenishBody: state.bodies.replenish, mergedBody });
  const paint = () => { state.costById = costMapOf([...(state.bodies.replenish?.groups || []), ...(state.bodies.new?.groups || []), ...(state.manualGroups || [])]);
    const element = panelEl(state.tab); if (!element) return;
    if (state.tab === 'pending') {
      const view = submittedCtl ? submittedCtl.view() : { expanded: state.submittedExpanded, detailLoading: state.submittedDetailLoading, hasMore: false };
      element.innerHTML = pendingListHtml(draft, config, supplierNameMap(state.bodies), state.submitted, { ...view, filterIds: state.bodies.replenish && state.bodies.new ? currentFilterIds() : null, draftSavedAt: draft?.savedAt || '', draftDirty: draft?.dirty === true });
      return;
    }
    const error = state.errors.suggested || state.errors.replenish || state.errors.new;
    if (rangeHost) rangeHost.innerHTML = !error && state.bodies.replenish && state.bodies.new
      ? rangeBarHtml(displayBody().range?.days, config, state.todayOnly ? { text: config.texts.todayRange } : {}) : '';
    if (error) { element.innerHTML = errorHtml(error, config); return; }
    element.innerHTML = state.bodies.replenish && state.bodies.new
      ? suggestedHtml({ body: displayBody(), draft, store, supplierId: state.supplierId, config, modify: Boolean(modifyCtl.active()), todayActive: state.todayOnly, supplierGroups: state.todayOnly ? (state.bodies.replenish?.groups || []) : null })
      : emptyHtml(config.texts.loading);
  };
  const refreshNumbers = () => { for (const tab of DATA_TABS) { if (!state.bodies[tab] || state.errors[tab]) continue; panels[tab].refresh(host, { body: state.bodies[tab], draft, store }); } submitCtl.renderBottom(host, draft); };
  const loadData = async (tab, force = false) => {
    if (!force && state.bodies[tab]) return null; state.errors[tab] = '';
    try {
      const result = await panels[tab].load({ api: remote, store, draft, force });
      if (tab === 'replenish') result.body = { ...result.body, groups: manual?.merge(result.body?.groups || []) || result.body?.groups || [] };
      state.bodies[tab] = result.body;
      state.loadedAt[tab] = Date.now();
      return { tab, body: result.body };
    } catch (error) {
      state.errors[tab] = error?.message || config.texts.loadFailed;
      return null;
    }
  };
  const loadAll = async (force = false) => {
    const results = await Promise.all([loadData('replenish', force), loadData('new', force)]);
    const next = results.reduce((acc, result) => (result ? store.seedDefaults(acc, result.tab, result.body.groups || []) : acc), draft);
    setDraft(next); paint(); refreshNumbers();
  };
  const refresher = createRefresher({ host, config, panels, remote, getStore: () => store, getDraft: () => draft, state, setDraft: (next) => setDraft(next), paint, refreshNumbers, submitCtl, reload: () => loadAll(true) });
  const metaOf = (recordId) => metaOfState(state, recordId);
  const spotSoldOf = (recordId, size) => spotSoldOfState(state, recordId, size);
  const syncRow = (recordId, size) => syncRowState(host, store, draft, recordId, size);
  const applyQuantity = (recordId, size, quantity) => { setDraft(markDirty(store.setQuantity(draft, metaOf(recordId), size, quantity))); syncRow(recordId, size); refreshNumbers(); };
  const groupOf = (recordId) => (state.bodies.replenish?.groups || []).find((item) => item.productRecordId === recordId) || (state.bodies.new?.groups || []).find((item) => item.productRecordId === recordId) || manual?.find(recordId);
  submittedCtl = createSubmittedController({ config, api: remote, state, paint, toast: (message) => submitCtl.toast(host, message) });
  const activate = async (tab, options = {}) => {
    if (!TABS.includes(tab)) return;
    state.tab = tab;
    const searchWrap = host.querySelector('.pr-search'); if (searchWrap) searchWrap.hidden = tab === 'pending';
    if (rangeHost) rangeHost.hidden = tab === 'pending'; if (rangeRow) rangeRow.hidden = tab === 'pending';
    if (queryRow) queryRow.hidden = tab === 'pending';
    host.querySelectorAll('[data-pr-tab]').forEach((button) => button.classList.toggle('active', button.dataset.prTab === tab));
    TABS.forEach((id) => panelEl(id)?.classList.toggle('hidden', id !== tab));
    if (tab === 'pending') { paint(); void submittedCtl.load(); return; }
    if (!state.bodies.replenish || !state.bodies.new) await loadAll(options.force === true);
    else paint();
  };
  const modifyCtl = createModifyController({ host, config, api: remote, getStore: () => store, getDraft: () => draft, setDraft, toast: submitCtl.toast, getAutoSave: () => autoSave, onDone: async () => { setDraft(store.ensure()); await submittedCtl.load(); await activate('pending'); } }); const deleteCtl = createDeleteController({ host, config, api: remote, state, paint, toast: (message) => submitCtl.toast(host, message), submittedCtl, modifyCtl });
  host.addEventListener('click', async (event) => {
    const tabButton = event.target.closest('[data-pr-tab]');
    if (tabButton) { search.hide(); await activate(tabButton.dataset.prTab); return; }
    const expandButton = event.target.closest('[data-pr-expand-batch]');
    if (expandButton) { await submittedCtl.toggle(expandButton.dataset.prExpandBatch); return; }
    if (event.target.closest('[data-pr-more]')) { await submittedCtl.load({ append: true }); return; }
    const deleteButton = event.target.closest('[data-pr-delete-batch]'); if (deleteButton) { await deleteCtl.remove(deleteButton); return; }
    const modifyButton = event.target.closest('[data-pr-modify-batch]');
    if (modifyButton) {
      const batchNo = modifyButton.dataset.prModifyBatch;
      const batch = await submittedCtl.prepareModify(batchNo);
      if (!batch) return submitCtl.toast(host, config.texts.detailLoadFailed);
      const started = modifyCtl.start(batch);
      if (!started.ok) return submitCtl.toast(host, started.error); autoSave?.schedule();
      state.supplierId = batch.supplier_record_id || ''; await activate('suggested'); return;
    }
    if (handleTodayClick(event, { state, paint, refreshNumbers })) return;
    const supplier = event.target.closest('[data-pr-supplier]');
    if (supplier) { if (modifyCtl.active() && !modifyCtl.supplierAllowed(supplier.dataset.prSupplier)) return submitCtl.toast(host, config.texts.modifySupplierLocked); search.hide(); state.todayOnly = false; state.supplierId = supplier.dataset.prSupplier || ''; paint(); return; }
    const step = event.target.closest('[data-pr-step]');
    if (step) {
      const { record, size } = step.dataset;
      const delta = Number(step.dataset.prStep);
      const current = store.quantityOf(draft, record, Number(size));
      const spot = current === 0 && delta > 0 ? spotSoldOf(record, Number(size)) : 0;
      applyQuantity(record, Number(size), spot > 0 ? spot : current + delta);
      return;
    }
    const addSize = event.target.closest('[data-pr-add-size]');
    if (addSize) {
      const recordId = addSize.dataset.record;
      modal.open(recordId, (id, rows) => {
        const group = groupOf(id);
        const error = customRowsError({ group, draft, recordId: id, rows, store });
        if (error) return { error: error === 'duplicate' ? config.texts.customSizeDuplicate : (error === 'required' ? config.texts.customSizeRequired : config.texts.customSizeInvalid) };
        setDraft(markDirty(addCustomSizesRespectingStandard({
          draft, meta: metaOf(id), rows, standardSizes: sizesOfGroup(group), store })));
        paint(); refreshNumbers();
        return {};
      });
      return;
    }
    const removeSize = event.target.closest('[data-pr-custom-remove]');
    if (removeSize) {
      setDraft(markDirty(store.removeCustomSize(draft, metaOf(removeSize.dataset.record), removeSize.dataset.size)));
      paint(); refreshNumbers();
      return;
    }
    if (event.target.closest('[data-pr-retry]')) { await loadAll(true); return; }
    if (event.target.closest('[data-pr-refresh]')) { await refresher.refresh(); return; }
    if (event.target.closest('[data-pr-save]')) {
      await saveDraftFromClick({ autoSave, host, config, toast: (message) => submitCtl.toast(host, message) }); return;
    }
    if (event.target.closest('[data-pr-clear]')) {
      await clearDraftFromClick({ autoSave, api: remote, store, draft, config, setDraft, paint, refreshNumbers, modifyActive: () => modifyCtl.active(), onClearModify: () => modifyCtl.clear() }); return;
    }
    if (event.target.closest('[data-pr-submit]')) {
      await submitDraftFromClick({
        autoSave, draft,
        validate: (value) => customSizeErrorMessage({ draft: value, bodies: state.bodies, tabs: DATA_TABS, store }, config),
        modify: modifyCtl.active() ? (value) => modifyCtl.submit(value) : null,
        submit: (value) => submitCtl.submit(host, value),
        onError: (message) => submitCtl.toast(host, message),
        onSuccess: (modified) => { autoSave?.dispose(); setDraft(store.ensure()); if (!modified) { paint(); refreshNumbers(); } },
      });
    }
  });
  host.addEventListener('input', (event) => {
    const input = event.target.closest('[data-pr-qty]');
    if (input) quantityInput({ input, config, applyQuantity });
  });
  installSuggestedMotion({ host, config, state, getDraft: () => draft, getBody: displayBody, getPanel: () => panelEl('suggested') });
  manual = createManualController({ host, state, config, remote, getDraft: () => draft, getStore: () => store, setDraft, markDirty, activate, paint, refreshNumbers, toast: (message) => submitCtl.toast(host, message) });
  const search = createProcurementSearch({
    host, config,
    getBodies: () => state.bodies,
    ensureLoaded: async () => { await loadAll(false); },
    toast: (message) => submitCtl.toast(host, message),
    onSelect: async ({ supplier, record, scanned, manual: manualHit }) => {
      if (manualHit) { await manual.add(record); return; }
      state.supplierId = supplier;
      await activate('suggested');
      scrollGroupBelowHeader(host, record);
      if (scanned) highlightGroup(host, record, config.scan?.highlightMs);
    },
  });
  const start = async () => {
    let user = null;
    try {
      user = await ensureProcurementAuth();
    } catch (error) {
      panelEl('suggested').innerHTML = errorHtml(config.texts.authFailed + describeError(error), config);
      showLoginButton();
      return;
    }
    if (!user) return;
    const openId = String(user.open_id || '');
    if (!openId) { panelEl('suggested').innerHTML = errorHtml(config.texts.loadFailed, config); return; }
    store = createDraftStore({ openId, config });
    setDraft(await restoreProcurementDraft({ store, api: remote, config }));
    autoSave = startProcurementDraftAutoSave({
      host, store, api: remote, config, getDraft: () => draft, setDraft,
    });
    const restoredModify = modifyCtl.restore(draft);
    if (restoredModify) state.supplierId = restoredModify.supplierRecordId || '';
    submitCtl.renderBottom(host, draft, { canClear: !modifyCtl.active() });
    await activate('suggested');
    await manual.restore();
    refresher.startAuto();
  };
  void start(); return { activate };
}