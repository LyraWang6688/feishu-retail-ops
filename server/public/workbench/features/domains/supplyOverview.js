/** 「供应分析 → 供应总览」：四指标（总/净采购、总/净销售）+ 趋势 + 供应商表。 */
import { api } from '../../core/api-client.js';
import {
  SUPPLY_OVERVIEW_API,
  SUPPLY_OVERVIEW_GRANULARITIES,
  SUPPLY_OVERVIEW_TEXTS as T,
} from '../../config/supplierBalance.js';
import { showPageError } from '../../core/ui.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const fill = (text, values = {}) => String(text || '').replace(/\{(\w+)\}/g, (m, k) => (values[k] == null ? '' : String(values[k])));
const amount = (value) => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
  .format(Number(value) || 0);
const money = (value) => {
  const number = Number(value) || 0;
  return `${number < 0 ? '-¥' : '¥'}${amount(Math.abs(number))}`;
};
const qty = (value) => `${new Intl.NumberFormat('zh-CN').format(Number(value) || 0)} 双`;
const pair = (metric) => ({ amount: money(metric?.amount), qty: qty(metric?.qty) });
const ratioText = (value) => (value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toFixed(2));

const card = (label, metric, tone = '') => `
  <article class="so-card ${tone}">
    <span class="so-card-label">${esc(label)}</span>
    <strong class="so-card-amount">${money(metric?.amount)}</strong>
    <small class="so-card-qty">${qty(metric?.qty)}</small>
  </article>`;

const metricBlock = (label, metric) => `
  <div class="so-supplier-metric">
    <span>${esc(label)}</span>
    <b>${money(metric?.amount)}</b>
    <small>${qty(metric?.qty)}</small>
  </div>`;

const supplierCard = (supplier) => `
  <article class="so-supplier-card" data-so-supplier="${esc(supplier.name)}">
    <div class="so-supplier-head">
      <b>${esc(supplier.name)}</b>
      <span>净销售/净采购 ${ratioText(supplier.ratio)}</span>
    </div>
    <div class="so-supplier-grid">
      ${metricBlock('总采购', supplier.purchase.gross)}
      ${metricBlock('净采购', supplier.purchase.net)}
      ${metricBlock('总销售', supplier.sales.gross)}
      ${metricBlock('净销售', supplier.sales.net)}
      ${metricBlock('采购退货', supplier.purchase.return)}
      ${metricBlock('销售退货', supplier.sales.return)}
    </div>
  </article>`;

const supplierList = (suppliers) => {
  if (!suppliers.length) return '';
  const ordered = suppliers.slice().sort((a, b) => {
    if (a.name === T.unknownSupplier) return 1;
    if (b.name === T.unknownSupplier) return -1;
    return 0;
  });
  return `<div class="so-suppliers">${ordered.map(supplierCard).join('')}</div>`;
};

const trendValue = (bucket, mode, unit, side) => {
  const key = mode === 'net' ? 'net' : 'gross';
  const metric = bucket[side][key] || { amount: 0, qty: 0 };
  return unit === 'qty' ? Number(metric.qty) || 0 : Number(metric.amount) || 0;
};

const trendBar = (side, label, value, max, unit) => `
  <div class="so-bar-line">
    <span class="so-bar-name">${esc(label)}</span>
    <span class="so-bar-track"><i class="so-bar ${side} ${value < 0 ? 'is-negative' : ''}" style="width:${Math.min(100, Math.round((Math.abs(value) / max) * 100))}%"></i></span>
    <b class="so-bar-value">${unit === 'qty' ? qty(value) : money(value)}</b>
  </div>`;

const trend = (data, mode, unit) => {
  const buckets = data.buckets || [];
  if (!buckets.length) return '';
  const max = Math.max(1, ...buckets.flatMap((bucket) => [
    Math.abs(trendValue(bucket, mode, unit, 'purchase')),
    Math.abs(trendValue(bucket, mode, unit, 'sales')),
  ]));
  const rows = buckets.map((bucket) => `
    <div class="so-trend-row">
      <div class="so-trend-label">${esc(bucket.label)}${bucket.partial ? ' <em>进行中</em>' : ''}</div>
      <div class="so-trend-bars">
        ${trendBar('purchase', '采购', trendValue(bucket, mode, unit, 'purchase'), max, unit)}
        ${trendBar('sales', '销售', trendValue(bucket, mode, unit, 'sales'), max, unit)}
      </div>
    </div>`).join('');
  return `<div class="so-trend">${rows}</div>`;
};

export function createSupplyOverviewModule() {
  let host = null;
  let mounted = false;
  let loading = false;
  let data = null;
  const state = { granularity: 'month', mode: 'total', unit: 'amount' };

  const readControls = () => ({
    from: host?.querySelector('[data-so-from]')?.value || '',
    to: host?.querySelector('[data-so-to]')?.value || '',
  });

  const render = () => {
    if (!host) return;
    const error = host.querySelector('[data-so-error]');
    const body = host.querySelector('[data-so-body]');
    if (!data) {
      error.hidden = true;
      body.innerHTML = `<p class="so-empty">${esc(T.loading)}</p>`;
      return;
    }
    const totals = data.totals || {};
    const purchases = totals.purchase || { gross: {}, return: {}, net: {} };
    const sales = totals.sales || { gross: {}, return: {}, net: {} };
    const suppliers = Array.isArray(data.suppliers) ? data.suppliers : [];
    const refunds = data.refunds || { amount: 0, count: 0 };
    const reconcile = data.reconciliation || { ok: true, rows: [] };
    const missing = data.missing || {};
    const reconcileHtml = reconcile.ok
      ? `<p class="so-muted">${esc(T.reconcileOk)}</p>`
      : `<p class="so-warn">${esc(fill(T.reconcileFailed, {
        rows: (reconcile.rows || []).filter((row) => !row.ok).map((row) => `${row.label} 单据 ${row.doc_qty} / 流水 ${row.ledger_qty}`).join('；'),
      }))}</p>`;
    const missingHtml = [
      Number(missing.unmatched_sales_returns) > 0
        ? `<p class="so-warn">${esc(fill(T.unmatched, { count: missing.unmatched_sales_returns }))}</p>` : '',
      Number(missing.ledger_unknown_supplier) > 0
        ? `<p class="so-muted">有 ${Number(missing.ledger_unknown_supplier)} 笔流水未归到供应商，已计入「${esc(T.unknownSupplier)}」。</p>` : '',
    ].join('');
    body.innerHTML = `
      <div class="so-cards">
        ${card('总采购', purchases.gross, 'is-purchase')}
        ${card('净采购', purchases.net, 'is-purchase is-net')}
        ${card('总销售', sales.gross, 'is-sales')}
        ${card('净销售', sales.net, 'is-sales is-net')}
      </div>
      <p class="so-return-line">
        其中退货：采购 ${money(purchases.return?.amount)} · ${qty(purchases.return?.qty)}
        ｜ 销售 ${money(sales.return?.amount)} · ${qty(sales.return?.qty)}
        ｜ 退款 ${money(refunds.amount)}（${Number(refunds.count) || 0} 笔，不参与净销售）
      </p>
      <div class="so-switch">
        <span class="so-switch-group">
          <button type="button" data-so-mode="total" class="${state.mode === 'total' ? 'active' : ''}">总</button>
          <button type="button" data-so-mode="net" class="${state.mode === 'net' ? 'active' : ''}">净</button>
        </span>
        <span class="so-switch-group">
          <button type="button" data-so-unit="amount" class="${state.unit === 'amount' ? 'active' : ''}">金额</button>
          <button type="button" data-so-unit="qty" class="${state.unit === 'qty' ? 'active' : ''}">数量</button>
        </span>
      </div>
      ${trend(data, state.mode, state.unit)}
      ${supplierList(suppliers)}
      ${reconcileHtml}
      ${missingHtml}
    `;
    error.hidden = true;
    if (data.range) {
      const from = host.querySelector('[data-so-from]');
      const to = host.querySelector('[data-so-to]');
      if (from && !from.value) from.value = data.range.from;
      if (to && !to.value) to.value = data.range.to;
    }
  };

  const load = async ({ force = false } = {}) => {
    if (!host || loading) return;
    if (data && !force) return;
    loading = true;
    const error = host.querySelector('[data-so-error]');
    const body = host.querySelector('[data-so-body]');
    error.hidden = true;
    body.innerHTML = `<p class="so-empty">${esc(T.loading)}</p>`;
    try {
      const controls = readControls();
      const params = new URLSearchParams({ granularity: state.granularity });
      if (controls.from && controls.to) {
        params.set('from', controls.from);
        params.set('to', controls.to);
      }
      const result = await api.get(`${SUPPLY_OVERVIEW_API}?${params.toString()}`);
      data = result;
      render();
    } catch (failure) {
      data = null;
      body.innerHTML = '';
      error.hidden = false;
      error.textContent = T.failed;
      showPageError(T.failed);
    } finally {
      loading = false;
    }
  };

  const mount = (target) => {
    host = target;
    if (mounted) return;
    mounted = true;
    host.innerHTML = `
      <div class="so-page">
        <div class="so-controls">
          <div class="so-granularity" role="tablist" aria-label="时间粒度">
            ${SUPPLY_OVERVIEW_GRANULARITIES.map((item) => `<button type="button" data-so-granularity="${item.id}" class="${state.granularity === item.id ? 'active' : ''}">${item.label}</button>`).join('')}
          </div>
          <div class="so-range">
            <input type="date" data-so-from aria-label="开始日期">
            <span>~</span>
            <input type="date" data-so-to aria-label="结束日期">
            <button type="button" data-so-query>${T.query}</button>
          </div>
        </div>
        <p class="so-error" data-so-error hidden></p>
        <div data-so-body><p class="so-empty">${esc(T.loading)}</p></div>
      </div>`;
    host.querySelector('.so-granularity')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-so-granularity]');
      if (!button) return;
      const next = button.dataset.soGranularity || 'month';
      if (next === state.granularity) return;
      state.granularity = next;
      host.querySelectorAll('[data-so-granularity]').forEach((item) => {
        item.classList.toggle('active', item.dataset.soGranularity === next);
      });
      const from = host.querySelector('[data-so-from]');
      const to = host.querySelector('[data-so-to]');
      if (from) from.value = '';
      if (to) to.value = '';
      data = null;
      load({ force: true });
    });
    host.querySelector('[data-so-query]')?.addEventListener('click', () => {
      const controls = readControls();
      if (!controls.from !== !controls.to) {
        const from = host.querySelector('[data-so-from]');
        const to = host.querySelector('[data-so-to]');
        if (from) from.value = '';
        if (to) to.value = '';
      }
      data = null;
      load({ force: true });
    });
    host.addEventListener('click', (event) => {
      const mode = event.target.closest('[data-so-mode]');
      if (mode) {
        state.mode = mode.dataset.soMode || 'total';
        render();
        return;
      }
      const unit = event.target.closest('[data-so-unit]');
      if (unit) {
        state.unit = unit.dataset.soUnit || 'amount';
        render();
      }
    });
  };

  return { mount, load };
}
