/** 销售 → 客户往来：汇总 + 按客户分卡的未付款 / 留存款明细；客户姓名在流水行内补录。 */
import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { CUSTOMER_FUNDS_API as A, CUSTOMER_FUNDS_TEXTS as T } from '../../config/customerFunds.js';
import { salesOrderCardHtml } from '../shared/salesOrderCard.js';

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
const newSubmitKey = () => (globalThis.crypto?.randomUUID
  ? globalThis.crypto.randomUUID()
  : 'cf_' + Date.now().toString(36) + Math.random().toString(36).slice(2));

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
  const isSettled = (row) => row.settleStatus === '已结清';
  const windowMs = number(T.settledWindowDays) * 24 * 60 * 60 * 1000;
  const visibleAt = (row, now) => {
    if (!isSettled(row)) return true;
    const settledAt = number(row.settledAt);
    return settledAt > 0 && settledAt >= now - windowMs;
  };
  const visibleRows = (now = Date.now(), applyFilter = true) => state.rows.filter((row) => (
    (!applyFilter || !state.filter || row.customerKey === state.filter) && visibleAt(row, now)
  ));
  const customersOf = (rows) => {
    const map = new Map();
    for (const row of rows) {
      if (!map.has(row.customerKey)) map.set(row.customerKey, { key: row.customerKey, label: row.customerLabel });
    }
    return [...map.values()].sort((a, b) => {
      if (a.key === '__unassigned__') return 1;
      if (b.key === '__unassigned__') return -1;
      return a.label.localeCompare(b.label, 'zh-CN');
    });
  };
  const renderFilter = () => {
    const select = host?.querySelector('[data-cf-filter]');
    if (!select) return;
    const customers = customersOf(visibleRows(Date.now(), false));
    if (state.filter && !customers.some((item) => item.key === state.filter)) state.filter = '';
    const options = ['<option value="">' + esc(T.allCustomers) + '</option>'].concat(
      customers.map((item) => '<option value="' + esc(item.key) + '">' + esc(item.label) + '</option>'),
    );
    select.innerHTML = options.join('');
    select.value = state.filter;
  };
  const groupsOf = (rows) => {
    const map = new Map();
    for (const row of rows) {
      const group = map.get(row.customerKey) || {
        key: row.customerKey, label: row.customerLabel, customer: row.customer, contact: row.contact,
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
  const salesCardOf = (row) => {
    const goods = goodsOf(row);
    return {
      order_no: row.salesOrder || row.transactionId || '',
      recorded_at: row.occurredAt,
      total_amount: row.originalAmount,
      payments: [{ method: row.paymentStatus || '', amount: row.originalAmount, status: row.settleStatus }],
      details: goods.map((item) => ({
        number: item.product,
        color: item.color,
        size: item.size,
        actual_amount: goods.length === 1 ? row.openAmount : 0,
        fulfillment_status: row.settleStatus || '',
      })),
    };
  };
  const rowHtml = (row, { editable = true } = {}) => {
    // 2026-12-04 批注：期初余额行的顶部（客户未付款 / 未结清 / 金额）与卡片头重复，不再显示。
    const isOpening = String(row.transactionId || '').startsWith('INIT:');
    // 2026-12-04 批注：只给缺失的字段出现填写框；姓名已有但联系方式缺失 ⇒ 只出现联系方式。
    const needCustomer = editable && !String(row.customer || '').trim();
    const needContact = editable && !String(row.contact || '').trim();
    const customerField = needCustomer
      ? `<label><span>${esc(T.customerLabel)}</span><input data-cf-customer aria-label="${esc(T.customerLabel)}" value="${esc(row.customer)}" placeholder="${esc(T.customerPlaceholder)}" maxlength="50" autocomplete="off"></label>`
      : '';
    const contactField = needContact
      ? `<label><span>${esc(T.contactLabel)}</span><input data-cf-contact aria-label="${esc(T.contactLabel)}" value="${esc(row.contact)}" placeholder="${esc(T.contactPlaceholder)}" maxlength="50" autocomplete="off"></label>`
      : '';
    const customerForm = (needCustomer || needContact)
      ? `<div class="cf-txn-customer">${customerField}${contactField}<button type="button" class="btn" data-cf-save="${esc(row.recordId)}">${esc(T.save)}</button></div>`
      : '';
    return `<div class="cf-txn" data-cf-row="${esc(row.recordId)}">
    ${isOpening ? '' : `<div class="cf-txn-top"><div class="cf-row-title"><span class="cf-type ${typeClass(row.businessType)}">${esc(typeLabel(row))}</span></div></div>`}
    ${customerForm}
    ${salesOrderCardHtml(salesCardOf(row), { showColor: true, hideDetailAmount: true, hideDetailStatus: true })}
  </div>`;
  };
  const cardHtml = (group, { editable = true } = {}) => {
    // 2026-12-04 批注：填写区只出现缺失字段；已结清区域不需要填写。
    const contact = String(group.contact || '').trim();
    // 2026-12-04 批注：已结清区域的余额恒为 0，卡片头不再显示 ¥0，避免误读。
    const hideBalance = !editable && group.balanceImpact === 0;
    return `<article class="cf-card" data-cf-card="${esc(group.key)}">
    <div class="cf-card-head"><div class="cf-card-name"><h3>${esc(group.label)}</h3>${contact ? `<small class="cf-card-contact">${esc(contact)}</small>` : ''}</div>
      ${hideBalance ? '' : `<div class="cf-card-balance ${group.balanceImpact > 0 ? 'is-positive' : group.balanceImpact < 0 ? 'is-negative' : ''}"><strong>${money(group.balanceImpact)}</strong></div>`}</div>
    <div class="cf-txns">${group.rows.map((row) => rowHtml(row, { editable })).join('')}</div>
  </article>`;
  };
  const sectionsOf = () => {
    const rows = visibleRows();
    const open = rows.filter((row) => !isSettled(row));
    const settled = rows.filter(isSettled);
    return [
      { key: 'open', label: T.unsettledSection, hint: '', rows: open },
      { key: 'settled', label: T.settledSection, hint: T.settledHint, rows: settled },
    ].filter((section) => section.rows.length);
  };
  const openBucket = (row) => {
    if (row.businessType === T.weOwe) return 'deposit';
    if (row.businessType === T.customerOwes) return 'unpaid';
    return row.direction === T.weOwe ? 'deposit' : 'unpaid';
  };
  const bucketHtml = (bucket) => `<div class="cf-bucket" data-cf-bucket="${esc(bucket.key)}">
      <div class="cf-bucket-head"><h3>${esc(bucket.label)}</h3><span>${esc(T.count.replace('{count}', String(bucket.rows.length)))}</span></div>
      <div class="cf-list">${groupsOf(bucket.rows).map(cardHtml).join('')}</div>
    </div>`;
  const sectionHtml = (section) => {
    const content = section.key === 'open'
      ? [
        { key: 'unpaid', label: T.customerOwes, rows: section.rows.filter((row) => openBucket(row) === 'unpaid') },
        { key: 'deposit', label: T.weOwe, rows: section.rows.filter((row) => openBucket(row) === 'deposit') },
      ].filter((bucket) => bucket.rows.length).map(bucketHtml).join('')
      : `<div class="cf-list">${groupsOf(section.rows).map((group) => cardHtml(group, { editable: false })).join('')}</div>`;
    return `<section class="cf-section" data-cf-section="${esc(section.key)}">
    <div class="cf-section-head"><h2>${esc(section.label)}</h2>${section.hint ? `<span class="cf-section-hint">${esc(section.hint)}</span>` : ''}<span class="cf-section-count">${esc(T.count.replace('{count}', String(section.rows.length)))}</span></div>
    ${content}
  </section>`;
  };
  const renderList = () => {
    const node = host?.querySelector('[data-cf-list]');
    const count = host?.querySelector('[data-cf-count]');
    if (!node) return;
    const sections = sectionsOf();
    const total = sections.reduce((sum, section) => sum + section.rows.length, 0);
    if (count) count.textContent = T.count.replace('{count}', String(total));
    node.innerHTML = sections.length
      ? sections.map(sectionHtml).join('')
      : '<p class="cf-empty">' + esc(state.filter ? T.noMatch : T.noVisible) + '</p>';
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
    const contactInput = line?.querySelector('[data-cf-contact]');
    const button = line?.querySelector('[data-cf-save]');
    // 只出现缺失字段时，未出现的那个字段沿用原值，避免把已有姓名/联系方式清空。
    const customer = input ? String(input.value || '').trim() : String(row.customer || '').trim();
    const contact = contactInput ? String(contactInput.value || '').trim() : String(row.contact || '').trim();
    if (button) { button.disabled = true; button.textContent = T.saving; }
    try {
      const result = await api.post(A.customer(recordId), { customer, contact, submitKey: newSubmitKey() });
      if (!result?.redirect_url) throw new Error(T.saveFailed);
      window.location.assign(result.redirect_url);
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
        const input = event.target.closest('[data-cf-customer], [data-cf-contact]');
        if (!input) return;
        const row = input.closest('[data-cf-row]');
        if (row) void saveCustomer(row.dataset.cfRow);
      });
      void load();
    },
  };
}
