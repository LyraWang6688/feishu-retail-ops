import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { showPageError } from '../../core/ui.js';
import { bindScrollHints } from '../shared/scrollHint.js';
import { bindDateControl, dateFieldHtml } from '../shared/dateField.js';
import { bindProductSearch, productSearchHtml } from '../shared/productSearch.js';
import { INVENTORY_LEDGER_PAGE as PAGE } from '../../config/inventoryLedger.js';
import { overviewHtml } from './overview.js';

const fill = (text, values = {}) => String(text || '').replace(/\{(\w+)\}/g, (m, key) => (values[key] == null ? '' : String(values[key])));
const cellText = (value) => (value === null || value === undefined ? '' : String(value));
const dateKey = (date) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type) => (parts.find((part) => part.type === type) || {}).value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
};
const todayKey = () => dateKey(new Date());
const timeText = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || '');
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(date);
  const get = (type) => (parts.find((part) => part.type === type) || {}).value || '';
  return `${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
};
const TABS = Array.isArray(PAGE.tabs) ? PAGE.tabs : [];

const rowHtml = (row) => `<tr role="row">
  ${PAGE.columns.map((column) => {
    const value = column.key === 'time' ? timeText(row.created_at) : cellText(row[column.key]);
    const delistedClass = column.key === 'number' && row.delisted ? ' product-delisted' : '';
    return `<td class="ledger-cell ${column.cls || ''}${delistedClass}" role="cell" data-ledger-field="${escapeHtml(column.key)}">${escapeHtml(value)}</td>`;
  }).join('')}
</tr>`;

const tableHtml = (rows) => `<div class="ledger-scroll-wrap scroll-hint-wrap" data-scroll-wrap><div class="ledger-viewport" data-scroll-area>
  <table class="ledger-table" role="table" aria-label="${escapeHtml(PAGE.texts.ledgerTitle)}">
    <thead><tr role="row">${PAGE.columns.map((column) => `<th class="ledger-cell ${column.cls || ''}" role="columnheader">${escapeHtml(column.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(rowHtml).join('')}</tbody>
  </table>
</div></div>`;

const tabsHtml = () => TABS.map((tab) => `<button class="ledger-tab${tab.id === 'overview' ? ' active' : ''}" type="button" role="tab" data-ledger-tab="${escapeHtml(tab.id)}" aria-selected="${tab.id === 'overview'}">${escapeHtml(tab.label)}</button>`).join('');

export function createInventoryLedgerModule() {
  const state = {
    host: null, tab: 'overview', data: null, loading: false, error: '',
    overview: null, overviewLoading: false, overviewError: '',
    from: '', to: '', product: null, seq: 0, controller: null,
  };

  function activeTab() {
    return TABS.some((tab) => tab.id === state.tab) ? state.tab : (TABS[0]?.id || 'overview');
  }

  function renderTabs(host) {
    const current = activeTab();
    host.querySelectorAll('[data-ledger-tab]').forEach((button) => {
      const selected = button.dataset.ledgerTab === current;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
    });
  }

  function summaryText(data) {
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const total = Number.isFinite(Number(data?.total)) ? Number(data.total) : rows.length;
    const range = data?.from === data?.to ? data.from : `${data?.from || state.from} 至 ${data?.to || state.to}`;
    return data?.truncated
      ? `${range} · ${fill(PAGE.texts.total, { total })} · ${fill(PAGE.texts.recent, { shown: rows.length })}`
      : `${range} · ${fill(PAGE.texts.total, { total })}`;
  }

  function renderBody() {
    const host = state.host;
    const body = host?.querySelector('[data-ledger-body]');
    const summary = host?.querySelector('[data-ledger-summary]');
    if (!body) return;
    const tab = activeTab();
    if (tab === 'overview') {
      if (summary) summary.textContent = '';
      if (state.overviewLoading) { body.innerHTML = `<p class="ledger-empty">${escapeHtml(PAGE.texts.overviewLoading)}</p>`; return; }
      if (state.overviewError) { body.innerHTML = `<p class="ledger-empty">${escapeHtml(state.overviewError)}</p>`; return; }
      body.innerHTML = state.overview
        ? overviewHtml(state.overview)
        : `<p class="ledger-empty">${escapeHtml(PAGE.texts.overviewLoading)}</p>`;
      return;
    }
    if (summary) summary.textContent = state.data ? summaryText(state.data) : '';
    // 货品搜索框只建一次：查询/换 tab 时只换结果区，避免把用户正在输入的内容和
    // 搜索防抖计时器一起重建（product-search e2e 曾在 CI 上抓到这一手）。
    let results = body.querySelector('[data-ledger-results]');
    if (!results) {
      body.innerHTML = productSearchHtml({ mode: 'inventoryLedger', selected: state.product }) + '<div data-ledger-results></div>';
      bindProductSearch(body, {
        mode: 'inventoryLedger',
        selected: state.product,
        onSelect: (item) => { state.product = item; void loadLedger(); },
        onClear: () => { state.product = null; void loadLedger(); },
      });
      results = body.querySelector('[data-ledger-results]');
    }
    if (!results) return;
    if (!state.data) {
      results.innerHTML = state.loading
        ? `<p class="ledger-empty">${escapeHtml(PAGE.texts.loading)}</p>`
        : state.error
          ? `<p class="ledger-empty">${escapeHtml(state.error)}</p>`
          : '';
      return;
    }
    const notice = [
      state.loading ? `<p class="ledger-status">${escapeHtml(PAGE.texts.refreshing)}</p>` : '',
      state.data?.stale ? `<p class="ledger-status ledger-stale">${escapeHtml(PAGE.texts.stale)}</p>` : '',
      state.error ? `<p class="ledger-status ledger-error">${escapeHtml(state.error)}</p>` : '',
    ].join('');
    const rows = Array.isArray(state.data.rows) ? state.data.rows : [];
    results.innerHTML = notice + (rows.length ? tableHtml(rows) : `<p class="ledger-empty">${escapeHtml(PAGE.texts.empty)}</p>`);
    if (rows.length) bindScrollHints(results);
  }

  function currentRange() {
    const host = state.host;
    return {
      from: host?.querySelector('[data-ledger-from]')?.value || '',
      to: host?.querySelector('[data-ledger-to]')?.value || '',
    };
  }

  async function loadLedger() {
    const host = state.host;
    const { from, to } = currentRange();
    state.from = from;
    state.to = to;
    const body = host?.querySelector('[data-ledger-body]');
    if (!body) return;
    const summary = host?.querySelector('[data-ledger-summary]');
    if (state.controller) state.controller.abort();
    const controller = new AbortController();
    state.controller = controller;
    const seq = ++state.seq;
    if (from && to && from > to) {
      state.loading = false;
      state.error = PAGE.texts.invalidRange;
      if (summary) summary.textContent = PAGE.texts.invalidRange;
      renderBody();
      return;
    }
    state.loading = true;
    state.error = '';
    renderBody();
    try {
      const query = new URLSearchParams();
      if (from) query.set('from', from);
      if (to) query.set('to', to);
      if (state.product?.recordId) query.set('productRecordId', state.product.recordId);
      const data = await api.get(query.toString() ? `${PAGE.api}?${query}` : PAGE.api, {
        signal: controller.signal,
      });
      if (seq !== state.seq || state.controller !== controller) return;
      state.data = data;
      state.loading = false;
      renderBody();
    } catch (error) {
      if (error?.name === 'AbortError' || seq !== state.seq || state.controller !== controller) return;
      state.loading = false;
      state.error = PAGE.texts.failed;
      renderBody();
      if (!state.data) showPageError(String(error?.message || ''));
    } finally {
      if (state.controller === controller) state.controller = null;
    }
  }

  // 库存总览：日期栏只作用于 B 段（库存变动）；A 段是实时快照。
  async function loadOverview() {
    const host = state.host;
    const { from, to } = currentRange();
    state.from = from;
    state.to = to;
    if (!host?.querySelector('[data-ledger-body]')) return;
    const seq = ++state.seq;
    if (from && to && from > to) {
      state.overviewLoading = false;
      state.overviewError = PAGE.texts.invalidRange;
      state.overview = null;
      renderBody();
      return;
    }
    state.overviewLoading = true;
    state.overviewError = '';
    state.overview = null;
    renderBody();
    try {
      const query = new URLSearchParams();
      if (from) query.set('from', from);
      if (to) query.set('to', to);
      const data = await api.get(query.toString() ? `${PAGE.overviewApi}?${query}` : PAGE.overviewApi);
      if (seq !== state.seq) return;
      state.overview = data;
      state.overviewLoading = false;
      renderBody();
    } catch (error) {
      if (seq !== state.seq) return;
      state.overviewLoading = false;
      state.overviewError = PAGE.texts.overviewFailed;
      renderBody();
      showPageError(String(error?.message || ''));
    }
  }

  function loadCurrent() {
    return activeTab() === 'overview' ? loadOverview() : loadLedger();
  }

  return {
    mount(host) {
      state.host = host;
      state.tab = 'overview';
      state.data = null;
      state.loading = false;
      state.error = '';
      state.overview = null;
      state.overviewLoading = false;
      state.overviewError = '';
      state.from = '';
      state.to = '';
      state.product = null;
      state.seq = 0;
      showPageError('');
      const today = todayKey();
      host.innerHTML = `<div class="domain-page ledger-page">
        <div class="ledger-sticky-head">
          <div class="ledger-filters">
            ${dateFieldHtml({ label: PAGE.texts.startLabel, labelClass: 'ledger-filter', inputAttr: 'data-ledger-from', value: today, max: today })}
            ${dateFieldHtml({ label: PAGE.texts.endLabel, labelClass: 'ledger-filter', inputAttr: 'data-ledger-to', value: today, min: today })}
            <button class="ledger-btn" type="button" data-ledger-query>${escapeHtml(PAGE.texts.query)}</button>
          </div>
          <div class="ledger-tabs" role="tablist" aria-label="${escapeHtml(PAGE.texts.tabsLabel)}">${tabsHtml()}</div>
        </div>
        <p class="ledger-summary" data-ledger-summary></p>
        <div data-ledger-body></div>
      </div>`;
      const mainTabs = document.querySelector('.main-tabs');
      if (mainTabs) host.style.setProperty('--ledger-main-tabs-height', `${Math.ceil(mainTabs.getBoundingClientRect().height)}px`);
      renderTabs(host);
      const fromField = bindDateControl(host, '[data-ledger-from]');
      const toField = bindDateControl(host, '[data-ledger-to]');
      const fromInput = fromField.input;
      const toInput = toField.input;
      const syncBounds = () => {
        if (!fromInput || !toInput) return;
        toInput.min = fromInput.value || '';
        fromInput.max = toInput.value || '';
        if (fromInput.value && toInput.value && fromInput.value > toInput.value) {
          toInput.value = fromInput.value;
        }
        toInput.min = fromInput.value || '';
      };
      fromInput?.addEventListener('change', syncBounds);
      toInput?.addEventListener('change', () => {
        if (fromInput?.value && toInput.value && fromInput.value > toInput.value) {
          fromInput.value = toInput.value;
        }
        syncBounds();
      });
      host.querySelector('[data-ledger-query]')?.addEventListener('click', () => { void loadCurrent(); });
      host.querySelector('.ledger-tabs')?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-ledger-tab]');
        if (!button) return;
        state.tab = button.dataset.ledgerTab || 'overview';
        renderTabs(host);
        renderBody();
        // 切 tab 就重读当前视角：总览重算 B 段 + 刷新快照，流水按当前区间重查。
        void loadCurrent();
      });
      syncBounds();
      void loadCurrent();
    },
  };
}
