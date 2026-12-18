import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { showPageError } from '../../core/ui.js';
import { bindScrollHints } from '../shared/scrollHint.js';
import { bindDateControl, dateFieldHtml } from '../shared/dateField.js';
import { bindProductSearch, productSearchHtml } from '../shared/productSearch.js';
import { SALES_QUERY_PAGE as PAGE } from '../../config/salesQuery.js';
import { amountText, salesOrderCardHtml } from '../shared/salesOrderCard.js';
const dateKey = (date) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type) => (parts.find((part) => part.type === type) || {}).value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
};
const todayKey = () => dateKey(new Date());
const shortDate = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '';
  return dateKey(new Date(number)).slice(5);
};
const itemText = (part = {}) => [
  part.item_no,
  part.color,
  part.size ? `${part.size}${PAGE.texts.sizeUnit}` : '',
].filter(Boolean).join(' · ');

function afterSalesDetailHtml(rows) {
  return `<div class="sq-after-list">${rows.map((row) => {
    const original = row.original || {};
    const money = row.money || {};
    const exchange = row.exchange || null;
    const moneyLine = [
      money.action,
      money.amount == null ? '' : amountText(money.amount),
      money.method,
    ].filter(Boolean).join(' · ');
    const exchangeLine = exchange
      ? `${PAGE.texts.exchangeTo} ${itemText(exchange)} · ${amountText(exchange.amount)}`
      : '';
    return `<div class="sq-after-card">
      <div class="sq-after-card-head"><b>${escapeHtml(row.action || '')}</b><span>${escapeHtml(PAGE.texts.afterSalesAt)} ${escapeHtml(shortDate(row.completed_at))}</span></div>
      <div class="sq-after-card-line">${escapeHtml(PAGE.texts.originalSaleAt)} ${escapeHtml(shortDate(original.sold_at))} · ${escapeHtml(itemText(original))} · ${escapeHtml(amountText(original.amount))}</div>
      ${exchangeLine ? `<div class="sq-after-card-line">${escapeHtml(exchangeLine)}</div>` : ''}
      ${moneyLine ? `<div class="sq-after-money">${escapeHtml(moneyLine)}</div>` : ''}
      ${row.remark ? `<div class="sq-after-remark">${escapeHtml(row.remark)}</div>` : ''}
      ${row.operator ? `<div class="sq-after-remark">${escapeHtml(PAGE.texts.afterSalesByLabel)} ${escapeHtml(row.operator)}</div>` : ''}
    </div>`;
  }).join('')}</div>`;
}

const TABS = Array.isArray(PAGE.texts.tabs) ? PAGE.texts.tabs : [];

// 2026-12-18（业务负责人）：每个小类各占一行（左标签 / 右数量·金额），不再横排挤在一行。
const volumeSubItemHtml = (label, item) => '<div class="sq-volume-subitem">'
  + '<span class="sq-volume-subname">' + escapeHtml(label) + '</span> '
  + '<span class="sq-volume-subvalue">' + (Number(item?.count) || 0) + ' 双 · ' + escapeHtml(amountText(Number(item?.amount) || 0)) + '</span>'
  + '</div>';

function methodsHtml(methods) {
  if (!methods.length) return `<p class="sq-empty">${escapeHtml(PAGE.texts.empty)}</p>`;
  // 2026-12-14（业务负责人）：交易方式不再用条形图，改成三列表格（方式 / 累计金额 / 累计笔数）。
  const rows = methods.map((item) => `<tr>
    <td>${escapeHtml(item.method || '未标注方式')}</td>
    <td>${escapeHtml(amountText(item.amount))}</td>
    <td>${Number(item.count) || 0} 笔</td>
  </tr>`).join('');
  return `<div class="sq-table-scroll"><table class="sq-table sq-methods-table">
    <thead><tr><th>${escapeHtml(PAGE.texts.methods)}</th><th>${escapeHtml(PAGE.texts.methodAmount)}</th><th>${escapeHtml(PAGE.texts.methodCount)}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function breakdownRows(rows) {
  if (!rows.length) return `<tr><td colspan="3" class="sq-empty">${escapeHtml(PAGE.texts.empty)}</td></tr>`;
  return rows.map((row) => `<tr>
    <td>${escapeHtml(row.name)}</td>
    <td>${row.delivered_count} / ${escapeHtml(amountText(row.delivered_amount))}</td>
    <td>${row.undelivered_count} / ${escapeHtml(amountText(row.undelivered_amount))}</td>
  </tr>`).join('');
}

function ordersHtml(orders) {
  if (!orders.length) return `<p class="sq-empty">${escapeHtml(PAGE.texts.empty)}</p>`;
  return orders.map((order) => salesOrderCardHtml(order, { strikeDelisted: true })).join('');
}

export function overviewHtml(data) {
  const summary = data?.summary || {};
  const revenue = Number(summary.revenue || 0);
  const netRevenue = Number(summary.net_revenue ?? revenue);
  const refundAmount = Number(summary.refund_amount || 0);
  const retained = summary.retained || { amount: 0, count: 0 };
  const unpaid = summary.unpaid || { amount: 0, count: 0 };
  const pending = summary.pending || { amount: 0, count: 0 };
  const accessorySales = Number(summary.accessory_sales?.amount || 0);
  const methods = Array.isArray(summary.payment_methods) ? summary.payment_methods : [];
  const delivered = summary.delivered || { count: 0, amount: 0 };
  const undelivered = summary.undelivered || { count: 0, amount: 0 };
  // 2026-12-10（业务负责人）：售后情况搬去独立 tab「售后明细」；
  //   这里只留「销售数量」里的售后小卡（退货/换货双数）。
  const afterSales = summary.after_sales || {};
  const volumeBreakdown = summary.volume_breakdown || {};
  const returns = afterSales.returns || { orders: 0, items: 0, refund_amount: 0, retained_amount: 0 };
  const exchanges = afterSales.exchanges || { orders: 0, items: 0 };
  const excluded = [];
  if (Number(pending.amount || 0) > 0) excluded.push(PAGE.texts.pendingLabel + ' ' + amountText(pending.amount));
  if (Number(unpaid.amount || 0) > 0) excluded.push(PAGE.texts.unpaidLabel + ' ' + amountText(unpaid.amount));
  return `
    <div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.amountTitle)}</h2></div>
    <div class="sq-top">
      <div class="sq-revenue">
        <div class="sq-revenue-net" role="group" aria-label="${escapeHtml(PAGE.texts.netRevenue)} = ${escapeHtml(PAGE.texts.revenue)} − ${escapeHtml(PAGE.texts.refundLabel)}">
          <span class="sq-revenue-net-label">${escapeHtml(PAGE.texts.netRevenue)}</span>
          <b class="sq-revenue-net-value">${escapeHtml(amountText(netRevenue))}</b>
          <small class="sq-revenue-equation">${escapeHtml(PAGE.texts.revenue)} ${escapeHtml(amountText(revenue))} − ${escapeHtml(PAGE.texts.refundLabel)} ${escapeHtml(amountText(refundAmount))}</small>
        </div>
        <small>${escapeHtml(PAGE.texts.accessoryIncluded)}${escapeHtml(amountText(accessorySales))}</small>
        ${Number(retained.amount || 0) > 0 ? `<small>${escapeHtml(PAGE.texts.retainedLabel)} ${escapeHtml(amountText(retained.amount))}${escapeHtml(PAGE.texts.retainedHint)}</small>` : ''}
        ${excluded.length ? `<small>${escapeHtml(PAGE.texts.excludedLabel)}${escapeHtml(excluded.join(' · '))}</small>` : ''}
      </div>
      <div class="sq-card"><div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.methods)}</h2></div>${methodsHtml(methods)}</div>
    </div>
    <div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.volumeTitle)}</h2></div>
    <div class="sq-card sq-volume-list">
      <div class="sq-volume-row" data-volume-row="delivered">
        <div class="sq-volume-mainrow">
          <span class="sq-volume-name">${escapeHtml(PAGE.texts.deliveredBy)}</span>
          <strong class="sq-volume-count">${delivered.count} 双</strong>
          <span class="sq-volume-amount">${escapeHtml(amountText(delivered.amount))}</span>
        </div>
        <div class="sq-volume-subs">
          ${volumeSubItemHtml(PAGE.texts.volumeSpot, volumeBreakdown.delivered?.spot)}
          ${volumeSubItemHtml(PAGE.texts.volumePrepaid, volumeBreakdown.delivered?.prepaid)}
          ${volumeSubItemHtml(PAGE.texts.exchangesLabel, volumeBreakdown.delivered?.exchange)}
        </div>
      </div>
      <div class="sq-volume-row" data-volume-row="undelivered">
        <div class="sq-volume-mainrow">
          <span class="sq-volume-name">${escapeHtml(PAGE.texts.volumeUndelivered)}</span>
          <strong class="sq-volume-count">${undelivered.count} 双</strong>
          <span class="sq-volume-amount">${escapeHtml(amountText(undelivered.amount))}</span>
        </div>
        <div class="sq-volume-subs">
          ${volumeSubItemHtml(PAGE.texts.volumePrepaid, volumeBreakdown.undelivered?.prepaid)}
          ${volumeSubItemHtml(PAGE.texts.exchangesLabel, volumeBreakdown.undelivered?.exchange)}
        </div>
      </div>
      <div class="sq-volume-row" data-volume-row="returns">
        <div class="sq-volume-mainrow">
          <span class="sq-volume-name">${escapeHtml(PAGE.texts.volumeReturns)}</span>
          ${afterSales.unavailable ? '' : `<strong class="sq-volume-count">${returns.items} 双</strong><span class="sq-volume-amount">${escapeHtml(amountText(volumeBreakdown.returns?.amount ?? returns.refund_amount))}</span>`}
        </div>
        ${afterSales.unavailable
          ? `<p class="sq-after-unavailable">${escapeHtml(PAGE.texts.afterSalesUnavailable)}</p>`
          : `<div class="sq-volume-subs">${volumeSubItemHtml(PAGE.texts.returnsLabel, volumeBreakdown.returns)}</div>`}
      </div>
    </div>
    <div class="sq-breakdown">
      <div class="sq-card"><div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.byCategory)}</h2></div>
        <div class="sq-table-scroll"><table class="sq-table"><thead><tr><th>类别</th><th>已交付（双 / 元）</th><th>预定未交付（双 / 元）</th></tr></thead><tbody>${breakdownRows(summary.by_category || [])}</tbody></table></div>
      </div>
      <div class="sq-card"><div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.byType)}</h2></div>
        <div class="sq-table-scroll"><table class="sq-table"><thead><tr><th>品类</th><th>已交付（双 / 元）</th><th>预定未交付（双 / 元）</th></tr></thead><tbody>${breakdownRows(summary.by_type || [])}</tbody></table></div>
      </div>
    </div>
    <div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.preorderTakenTitle)}</h2></div>
    ${preorderTakenHtml(summary.preorder_taken)}`;
}

// 2026-12-10（业务负责人）：售后情况独立成 tab「售后明细」，位置在销售明细与趋势分析之间。
export function afterSalesHtml(data) {
  const summary = data?.summary || {};
  const afterSales = summary.after_sales || {};
  const returns = afterSales.returns || { orders: 0, items: 0, refund_amount: 0, retained_amount: 0 };
  const exchanges = afterSales.exchanges || { orders: 0, items: 0 };
  const returnsMoney = [];
  if (Number(returns.refund_amount || 0) > 0) returnsMoney.push(PAGE.texts.refundLabel + ' ' + amountText(returns.refund_amount));
  if (Number(returns.retained_amount || 0) > 0) returnsMoney.push(PAGE.texts.retainedLabel + ' ' + amountText(returns.retained_amount));
  return `<div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.afterSalesTitle)}</h2></div>
    ${afterSales.unavailable ? `<p class="sq-after-unavailable">${escapeHtml(PAGE.texts.afterSalesUnavailable)}</p>` : ''}
    ${Array.isArray(summary.after_sales_rows) && summary.after_sales_rows.length
      ? afterSalesDetailHtml(summary.after_sales_rows)
      : `<div class="sq-after-sales">
      <div class="sq-after-row"><span>${escapeHtml(PAGE.texts.returnsLabel)}</span><b>${returns.orders} ${escapeHtml(PAGE.texts.ordersUnit)} · ${returns.items} ${escapeHtml(PAGE.texts.itemsUnit)}</b>${returnsMoney.length ? `<small>${escapeHtml(returnsMoney.join(' · '))}</small>` : ''}</div>
      <div class="sq-after-row"><span>${escapeHtml(PAGE.texts.exchangesLabel)}</span><b>${exchanges.orders} ${escapeHtml(PAGE.texts.ordersUnit)} · ${exchanges.items} ${escapeHtml(PAGE.texts.itemsUnit)}</b></div>
    </div>`}`;
}

function preorderTakenHtml(section = {}) {
  const rows = Array.isArray(section.rows) ? section.rows : [];
  const money = (value) => '¥' + Number(value || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  if (!rows.length) return `<p class="sq-preorder-empty">${escapeHtml(PAGE.texts.preorderTakenEmpty)}</p>`;
  const summary = PAGE.texts.preorderTakenSummary
    .replace('{n}', String(Number(section.count || 0)))
    .replace('{amount}', money(section.amount).slice(1));
  const list = rows.map((row) => {
    const item = [row.number || row.product, row.color, row.size === '' ? '' : row.size + PAGE.texts.sizeUnit]
      .filter(Boolean).join(' · ');
    return `<div class="sq-preorder-row" data-sq-preorder>
      <div class="sq-preorder-main"><b>${escapeHtml(row.order_no || '')}</b><span>${escapeHtml(item)}</span></div>
      <div class="sq-preorder-times">
        <span>${escapeHtml(PAGE.texts.preorderAtLabel)} ${escapeHtml(shortDate(row.sold_at))}</span>
        <span>${escapeHtml(PAGE.texts.deliveredAtLabel)} ${escapeHtml(shortDate(row.delivered_at))}</span>
        ${row.status === PAGE.texts.returnedTag ? `<span class="sq-preorder-tag">${escapeHtml(PAGE.texts.returnedTag)}</span>` : ''}
      </div>
      <b class="sq-preorder-amount">${escapeHtml(money(row.amount))}</b>
    </div>`;
  }).join('');
  return `<p class="sq-preorder-summary">${escapeHtml(summary)}</p><div class="sq-preorder-list">${list}</div>`;
}

function detailsHtml(data, product) {
  return `<div class="sq-detail-filter">${productSearchHtml({ mode: 'salesDetail', selected: product })}</div>
    <div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.orders)}</h2></div>
    <div class="sq-orders">${ordersHtml(data?.orders || [])}</div>`;
}

function tabsHtml() {
  return TABS.map((tab) => {
    const label = escapeHtml(tab.label);
    // 外链子 tab 是真正的 <a>：点击即浏览器跳转，不进入原来的 tab 状态机。
    if (tab.href) {
      return `<a class="sq-tab sq-tab-link" href="${escapeHtml(tab.href)}" data-sq-tab="${escapeHtml(tab.id)}">${label}</a>`;
    }
    return `<button class="sq-tab${tab.id === 'overview' ? ' active' : ''}" type="button" role="tab" data-sq-tab="${escapeHtml(tab.id)}" aria-selected="${tab.id === 'overview'}">${label}</button>`;
  }).join('');
}

export function createSalesQueryModule() {
  const state = { host: null, tab: 'overview', data: null, loading: false, error: '', product: null, controller: null };

  function activeTab() {
    return TABS.some((tab) => tab.id === state.tab) ? state.tab : (TABS[0]?.id || 'overview');
  }

  function renderTabs(host) {
    const current = activeTab();
    host.querySelectorAll('[data-sq-tab]').forEach((button) => {
      const selected = button.dataset.sqTab === current;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
    });
  }

  function renderBody() {
    const body = state.host?.querySelector('[data-sq-body]');
    if (!body) return;
    if (!state.data) {
      body.innerHTML = state.loading
        ? `<p class="sq-empty">${escapeHtml(PAGE.texts.loading)}</p>`
        : state.error
          ? `<p class="sq-empty">${escapeHtml(state.error)}</p>`
          : '<p class="sq-empty"></p>';
      return;
    }
    const notice = [
      state.loading ? `<p class="sq-status">${escapeHtml(PAGE.texts.refreshing)}</p>` : '',
      state.data?.stale ? `<p class="sq-status sq-stale">${escapeHtml(PAGE.texts.stale)}</p>` : '',
      state.error ? `<p class="sq-status sq-error">${escapeHtml(state.error)}</p>` : '',
    ].join('');
    const current = activeTab();
    const content = current === 'details'
      ? detailsHtml(state.data, state.product)
      : current === 'after-sales'
        ? afterSalesHtml(state.data)
        : overviewHtml(state.data);
    body.innerHTML = notice + content;
    if (current === 'details') {
      bindProductSearch(body, {
        mode: 'salesDetail',
        selected: state.product,
        onSelect: (item) => { state.product = item; void load(); },
        onClear: () => { state.product = null; void load(); },
      });
    }
    bindScrollHints(body);
  }

  async function load() {
    const host = state.host;
    const from = host?.querySelector('[data-sq-from]')?.value || '';
    const to = host?.querySelector('[data-sq-to]')?.value || '';
    if (!host?.querySelector('[data-sq-body]')) return;
    if (state.controller) state.controller.abort();
    const controller = new AbortController();
    state.controller = controller;
    if (from && to && from > to) {
      state.loading = false;
      state.error = PAGE.texts.invalidRange;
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
      if (state.controller !== controller) return;
      state.data = data;
      state.loading = false;
      renderBody();
    } catch (error) {
      if (error?.name === 'AbortError' || state.controller !== controller) return;
      state.loading = false;
      state.error = PAGE.texts.failed;
      renderBody();
      // 有旧数据时只显示行内错误，不再整页弹错。
      // 页面内已经有「读取失败」；不要把内部读预算标签（如 sales_filter:...超时）甩给她。
    } finally {
      if (state.controller === controller) state.controller = null;
    }
  }

  return {
    mount(host) {
      state.host = host;
      state.tab = 'overview';
      state.data = null;
      state.loading = false;
      state.error = '';
      state.product = null;
      showPageError('');
      const today = todayKey();
      host.innerHTML = `<div class="domain-page sq-page">
        <div class="sq-sticky-head">
          <div class="sq-filters">
            ${dateFieldHtml({ label: PAGE.texts.startLabel, labelClass: 'sq-filter', inputAttr: 'data-sq-from', value: today, max: today })}
            ${dateFieldHtml({ label: PAGE.texts.endLabel, labelClass: 'sq-filter', inputAttr: 'data-sq-to', value: today, min: today })}
            <label class="sq-filter"><span>${escapeHtml(PAGE.texts.quickRangeLabel)}</span><select data-sq-range>${PAGE.texts.quickRanges.map((item) => `<option value="${escapeHtml(item.value || item.days)}">${escapeHtml(item.label)}</option>`).join('')}</select></label>
            <button class="sq-btn" type="button" data-sq-query>${escapeHtml(PAGE.texts.query)}</button>
          </div>
          <div class="sq-tabs" role="tablist" aria-label="${escapeHtml(PAGE.texts.tabsLabel)}">${tabsHtml()}</div>
        </div>
        <div data-sq-body></div>
      </div>`;
      const mainTabs = document.querySelector('.main-tabs');
      if (mainTabs) host.style.setProperty('--sq-main-tabs-height', `${Math.ceil(mainTabs.getBoundingClientRect().height)}px`);
      renderTabs(host);
      const fromField = bindDateControl(host, '[data-sq-from]');
      const toField = bindDateControl(host, '[data-sq-to]');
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
      fromInput?.addEventListener('change', () => { syncBounds(); });
      toInput?.addEventListener('change', () => {
        if (fromInput?.value && toInput.value && fromInput.value > toInput.value) {
          fromInput.value = toInput.value;
        }
        syncBounds();
      });
      host.querySelector('[data-sq-query]')?.addEventListener('click', () => { void load(); });
      host.querySelector('.sq-tabs')?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-sq-tab]');
        if (!button || button.hasAttribute('href')) return;
        state.tab = button.dataset.sqTab || 'overview';
        renderTabs(host);
        renderBody();
      });
      host.querySelector('[data-sq-range]')?.addEventListener('change', (event) => {
        const selected = PAGE.texts.quickRanges.find((item) => String(item.value || item.days) === String(event.target.value));
        const days = Math.max(1, Number(selected?.days) || 1);
        const offset = Math.max(0, Number(selected?.offset) || 0);
        const end = new Date(Date.now() - offset * 86400000);
        const start = new Date(end.getTime() - (days - 1) * 86400000);
        fromInput.value = dateKey(start);
        toInput.value = dateKey(end);
        fromField.sync();
        toField.sync();
        syncBounds();
        void load();
      });
      syncBounds();
      void load();
    },
  };
}
