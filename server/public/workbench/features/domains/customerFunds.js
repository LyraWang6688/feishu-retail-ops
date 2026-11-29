/** 销售 → 客户往来：汇总 + 按客户分卡的未付款 / 留存款明细；客户姓名在流水行内补录。 */
import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { CUSTOMER_FUNDS_API as A, CUSTOMER_FUNDS_TEXTS as T } from '../../config/customerFunds.js';

const esc = (value) => escapeHtml(value == null ? '' : String(value));
const number = (value) => Number(value) || 0;
const money = (value) => {
  const n = number(value);
  return (n < 0 ? '-¥' : '¥') + Math.abs(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
};
const dateText = (value) => {
  const n = Number(value);
  if (!n) return '—';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(n));
  const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute;
};
const typeClass = (type) => (type === '客户未付款' ? 'is-unpaid' : type === '客户留存款' ? 'is-deposit' : 'is-opening');
const typeLabel = (row) => row.businessType || (row.source === '期初余额' ? '期初余额' : '客户往来');

export function createCustomerFundsModule() {
  let state = { rows: [], customers: [], totals: { unpaidAmount: 0, depositAmount: 0, balanceImpact: 0 }, filter: '', loading: true, error: '' };
  let host = null;

  const root = () => host?.querySelector('[data-cf-page]');
  const status = (text, error = false) => {
    const node = host?.querySelector('[data-cf-status]');
    if (!node) return;
    node.textContent = text || '';
    node.classList.toggle('error', error);
  };
  const renderSummary = () => {
    const node = host?.querySelector('[data-cf-summary]');
    if (!node) return;
    node.innerHTML = `
      <div class="cf-summary-card"><span>${esc(T.customerOwes)}</span><strong>${money(state.totals.unpaidAmount)}</strong></div>
      <div class="cf-summary-card is-deposit"><span>${esc(T.weOwe)}</span><strong>${money(state.totals.depositAmount)}</strong></div>
      <div class="cf-summary-card"><span>${esc(T.net)}</span><strong>${money(state.totals.balanceImpact)}</strong></div>`;
  };
  const renderFilter = () => {
    const select = host?.querySelector('[data-cf-filter]');
    if (!select) return;
    const options = ['<option value="">' + esc(T.allCustomers) + '</option>'].concat(
      state.customers.map((item) => '<option value="' + esc(item.key) + '">' + esc(item.label) + '</option>'),
    );
    select.innerHTML = options.join('');
    select.value = state.filter;
  };
  const groupsOf = () => {
    const map = new Map();
    for (const row of state.rows) {
      if (state.filter && row.customerKey !== state.filter) continue;
      const group = map.get(row.customerKey) || {
        key: row.customerKey, label: row.customerLabel, customer: row.customer,
        unpaidAmount: 0, depositAmount: 0, balanceImpact: 0, rows: [],
      };
      group.unpaidAmount += row.unpaidAmount;
      group.depositAmount += row.depositAmount;
      group.balanceImpact += row.balanceImpact;
      group.rows.push(row);
      map.set(row.customerKey, group);
    }
    return [...map.values()].sort((a, b) => {
      if (a.key === '__unassigned__') return 1;
      if (b.key === '__unassigned__') return -1;
      return a.label.localeCompare(b.label, 'zh-CN');
    });
  };
  const goodsOf = (row) => String(row.purchaseContent || '').trim()
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const parts = item.split('|').map((part) => part.trim());
      if (parts.length >= 4) return { product: parts[0], color: parts[1], size: parts[3], raw: item };
      return { product: item, color: '', size: '', raw: item };
    });
  const goodsCardHtml = (row) => {
    const goods = goodsOf(row);
    if (!goods.length) return '<div class="cf-goods-card cf-goods-empty">' + esc(T.purchaseMissing) + '</div>';
    const rows = goods.map((item) => {
      const name = item.color
        ? esc(item.product) + '<span class="cf-goods-color"> · ' + esc(item.color) + '</span>'
        : esc(item.product);
      const amount = goods.length === 1 ? money(row.openAmount) : '—';
      return '<tr><td class="cf-goods-product">' + name + '</td>'
        + '<td class="cf-goods-size">' + esc(item.size ? item.size + ' 码' : '—') + '</td>'
        + '<td class="cf-goods-amount">' + amount + '</td>'
        + '<td><span class="cf-goods-status">' + esc(row.settleStatus === '已结清' ? T.settled : T.notSettled) + '</span></td></tr>';
    }).join('');
    return '<div class="cf-goods-card"><div class="cf-goods-scroll"><table class="cf-goods-table"><tbody>' + rows + '</tbody></table></div></div>';
  };
  const rowHtml = (row) => `<div class="cf-txn" data-cf-row="${esc(row.recordId)}">
    <div class="cf-txn-top"><div class="cf-row-title"><span class="cf-type ${typeClass(row.businessType)}">${esc(typeLabel(row))}</span>
      <span class="cf-settle">${esc(row.settleStatus === '已结清' ? T.settled : T.notSettled)}</span></div>
      <strong class="cf-impact">${money(row.balanceImpact)}</strong></div>
    <div class="cf-txn-customer"><label>${esc(T.customerLabel)}
      <input data-cf-customer value="${esc(row.customer)}" placeholder="${esc(T.customerPlaceholder)}" maxlength="50" autocomplete="off">
    </label><button type="button" class="btn" data-cf-save="${esc(row.recordId)}">${esc(T.save)}</button></div>
    ${goodsCardHtml(row)}
    <div class="cf-txn-meta"><span>${esc(T.occurredAt)} ${esc(dateText(row.occurredAt))}</span>
      <span>${esc(T.paymentStatus)} ${esc(row.paymentStatus || '—')}</span>
      <span>${esc(T.source)} ${esc(row.source || '—')}</span></div>
    <div class="cf-txn-meta cf-txn-detail"><span>${esc(T.salesOrder)} ${esc(row.salesOrder || '—')}</span>
      <span>${esc(T.openAmount)} ${money(row.openAmount)}</span>
      <span>${esc(T.transactionId)} ${esc(row.transactionId || '—')}</span></div>
    <div class="cf-direction">${esc(row.direction || '—')}</div>
  </div>`;
  const cardHtml = (group) => `<article class="cf-card" data-cf-card="${esc(group.key)}">
    <div class="cf-card-head"><div class="cf-card-name"><h3>${esc(group.label)}</h3></div>
      <div class="cf-card-balance ${group.balanceImpact > 0 ? 'is-positive' : group.balanceImpact < 0 ? 'is-negative' : ''}"><strong>${money(group.balanceImpact)}</strong></div></div>
    <div class="cf-txns">${group.rows.map(rowHtml).join('')}</div>
  </article>`;
  const renderList = () => {
    const node = host?.querySelector('[data-cf-list]');
    const count = host?.querySelector('[data-cf-count]');
    if (!node) return;
    const groups = groupsOf();
    const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
    if (count) count.textContent = T.count.replace('{count}', String(total));
    node.innerHTML = groups.length ? groups.map(cardHtml).join('') : '<p class="cf-empty">' + esc(T.noMatch) + '</p>';
  };
  const render = () => {
    if (!root()) return;
    renderSummary();
    renderFilter();
    renderList();
    status(state.error || '', Boolean(state.error));
  };
  const load = async () => {
    state.loading = true;
    status(T.loading);
    try {
      const body = await api.get(A.list);
      state.rows = Array.isArray(body?.rows) ? body.rows : [];
      state.customers = Array.isArray(body?.customers) ? body.customers : [];
      state.totals = body?.totals || { unpaidAmount: 0, depositAmount: 0, balanceImpact: 0 };
      state.error = '';
      status(state.rows.length ? '' : T.empty);
    } catch (error) {
      state.error = error?.message || T.failed;
      status(state.error, true);
    } finally {
      state.loading = false;
      render();
    }
  };
  const saveCustomer = async (recordId) => {
    const row = state.rows.find((item) => item.recordId === recordId);
    if (!row) return;
    const line = host?.querySelector('[data-cf-row="' + recordId + '"]');
    const input = line?.querySelector('[data-cf-customer]');
    const button = line?.querySelector('[data-cf-save]');
    const customer = String(input?.value || '').trim();
    if (button) { button.disabled = true; button.textContent = T.saving; }
    try {
      await api.patch(A.customer(recordId), { customer });
      await load();
      status(T.saved);
    } catch (error) {
      status(error?.message || T.saveFailed, true);
      if (button) { button.disabled = false; button.textContent = T.save; }
    }
  };

  return {
    mount(container) {
      host = container;
      host.innerHTML = `<div class="domain-page cf-page" data-page-kind="customer-funds" data-cf-page>
        <div class="cf-summary" data-cf-summary></div>
        <div class="cf-toolbar"><label>${esc(T.customerLabel)}<select data-cf-filter></select></label>
          <span class="cf-count" data-cf-count></span></div>
        <p class="cf-status" data-cf-status role="status"></p>
        <div class="cf-list" data-cf-list aria-live="polite"></div>
      </div>`;
      host.addEventListener('change', (event) => {
        if (event.target.matches('[data-cf-filter]')) {
          state.filter = event.target.value;
          renderList();
        }
      });
      host.addEventListener('click', (event) => {
        const button = event.target.closest('[data-cf-save]');
        if (button) void saveCustomer(button.dataset.cfSave);
      });
      host.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        const input = event.target.closest('[data-cf-customer]');
        if (!input) return;
        const row = input.closest('[data-cf-row]');
        if (row) void saveCustomer(row.dataset.cfRow);
      });
      void load();
    },
  };
}
