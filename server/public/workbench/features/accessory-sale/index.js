import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { showPageError } from '../../core/ui.js';
import { showToast } from '../shared/toast.js';
import { ACCESSORY_SALE_PAGE as T } from '../../config/accessorySalePage.js';

const money = (value) => Number(value || 0).toLocaleString('zh-CN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});

export function createAccessorySaleModule() {
  // 2026-12-08：不再有手填合计（total 字段删除），合计恒 = Σ(单价×数量)
  const state = { host: null, accessories: [], methods: [], cart: new Map(), methodId: '', busy: false };

  const totalOf = () => [...state.cart.values()].reduce((sum, item) => sum + Number(item.price || 0) * item.quantity, 0);

  const renderCart = () => {
    const host = state.host;
    if (!host) return;
    const box = host.querySelector('[data-as-cart]');
    if (!box) return;
    const rows = [...state.cart.values()];
    box.innerHTML = rows.length ? rows.map((item) => `
      <div class="as-line" data-as-line="${escapeHtml(item.recordId)}">
        <div class="as-line-name">${escapeHtml(item.name)}</div>
        <input class="as-price" data-as-price type="number" inputmode="decimal" min="0" step="0.01" value="${escapeHtml(String(item.price ?? 0))}" aria-label="${escapeHtml(T.priceLabel)}">
        <input class="as-qty" data-as-qty type="number" inputmode="numeric" min="1" step="1" value="${item.quantity}" aria-label="${escapeHtml(T.quantityLabel)}">
        <div class="as-line-amount">¥${money(Number(item.price || 0) * item.quantity)}</div>
        <button class="as-remove" type="button" data-as-remove>删除</button>
      </div>`).join('') : `<p class="as-empty">${escapeHtml(T.cartEmpty)}</p>`;
    // 2026-12-08：合计改成只读展示 = Σ(单价×数量)
    const totalView = host.querySelector('[data-as-total-view]');
    if (totalView) totalView.textContent = `¥${money(totalOf())}`;
  };

  const render = () => {
    const host = state.host;
    if (!host) return;
    host.innerHTML = `
      <div class="as-page" data-page-kind="accessory-sale">
        <header class="as-head"><div><h1>${escapeHtml(T.title)}</h1><p>${escapeHtml(T.subtitle)}</p></div></header>
        <section class="as-card">
          <h2>${escapeHtml(T.selectedTitle)}</h2>
          <div data-as-cart></div>
          <div class="as-checkout">
            <div class="as-field"><span>${escapeHtml(T.totalLabel)}</span>
              <strong class="as-total-view" data-as-total-view>¥${money(totalOf())}</strong>
            </div>
            <label class="as-field">${escapeHtml(T.methodLabel)}
              <select data-as-method>
                ${state.methods.map((method) => `<option value="${escapeHtml(method.recordId)}"${method.recordId === state.methodId ? ' selected' : ''}>${escapeHtml(method.name)}</option>`).join('')}
              </select>
            </label>
          </div>
          <button class="as-submit" type="button" data-as-submit>${escapeHtml(T.submit)}</button>
        </section>
        <label class="as-search"><input data-as-search type="search" placeholder="${escapeHtml(T.searchPlaceholder)}" autocomplete="off"></label>
        <section class="as-card">
          <div class="as-list" data-as-list>
            ${state.accessories.length ? state.accessories.map((item) => `
              <article class="as-item" data-as-item="${escapeHtml(item.recordId)}">
                <div><strong>${escapeHtml(item.name)}</strong></div>
                <span class="as-price">¥${money(item.price)}</span>
                <button class="as-add" type="button" data-as-add>加入</button>
              </article>`).join('') : `<p class="as-empty">${escapeHtml(T.emptyAccessories)}</p>`}
          </div>
        </section>
      </div>`;
    bind();
    renderCart();
  };

  const filtered = (query) => {
    const keyword = String(query || '').trim().toLowerCase();
    if (!keyword) return state.accessories;
    return state.accessories.filter((item) => String(item.name || '').toLowerCase().includes(keyword));
  };

  const filterList = (query) => {
    const host = state.host;
    const list = host?.querySelector('[data-as-list]');
    if (!list) return;
    const rows = filtered(query);
    list.innerHTML = rows.length ? rows.map((item) => `
      <article class="as-item" data-as-item="${escapeHtml(item.recordId)}">
        <div><strong>${escapeHtml(item.name)}</strong></div>
        <span class="as-price">¥${money(item.price)}</span>
        <button class="as-add" type="button" data-as-add>加入</button>
      </article>`).join('') : `<p class="as-empty">${escapeHtml(T.emptyAccessories)}</p>`;
  };

  const add = (recordId) => {
    const accessory = state.accessories.find((item) => item.recordId === recordId);
    if (!accessory) return;
    const current = state.cart.get(recordId);
    state.cart.set(recordId, { ...accessory, quantity: (current?.quantity || 0) + 1 });
    renderCart();
  };

  const submit = async () => {
    const host = state.host;
    if (!host || state.busy) return;
    const items = [...state.cart.values()].map((item) => ({
      accessoryRecordId: item.recordId,
      quantity: item.quantity,
      amount: Math.round(Number(item.price || 0) * item.quantity * 100) / 100,
    }));
    // 2026-12-08：合计 = Σ(单价×数量)，不再取手填值
    const amount = Math.round(totalOf() * 100) / 100;
    const methodRecordId = String(host.querySelector('[data-as-method]')?.value || '');
    if (!items.length) { showToast(T.invalidItems); return; }
    if (!amount) { showToast(T.invalidAmount); return; }
    if (!methodRecordId) { showToast(T.invalidMethod); return; }
    state.busy = true;
    const button = host.querySelector('[data-as-submit]');
    if (button) { button.disabled = true; button.textContent = T.submitting; }
    showPageError('');
    try {
      const result = await api.post(T.api, { items, amount, methodRecordId });
      // 统一回执：直接回工作台，由 ?toast= 显示统一那句（单号只进 done，不显示）。
      window.location.assign(String(result?.redirect || '/workbench/'));
      return;
    } catch (error) {
      showToast(error?.message || T.failed);
      if (button) button.textContent = T.submit;
    } finally {
      state.busy = false;
      if (button) button.disabled = false;
    }
  };

  const bind = () => {
    const host = state.host;
    if (!host) return;
    host.querySelector('[data-as-search]')?.addEventListener('input', (event) => filterList(event.target.value));
    host.addEventListener('click', (event) => {
      const addButton = event.target.closest('[data-as-add]');
      if (addButton) { add(addButton.closest('[data-as-item]')?.dataset.asItem); return; }
      const removeButton = event.target.closest('[data-as-remove]');
      if (removeButton) {
        const id = removeButton.closest('[data-as-line]')?.dataset.asLine;
        state.cart.delete(id);
        renderCart();
        return;
      }
      if (event.target.closest('[data-as-submit]')) void submit();
    });
    host.addEventListener('change', (event) => {
      const qty = event.target.closest('[data-as-qty]');
      if (qty) {
        const id = qty.closest('[data-as-line]')?.dataset.asLine;
        const item = state.cart.get(id);
        const value = Number(qty.value);
        if (item && Number.isInteger(value) && value > 0) { item.quantity = value; renderCart(); }
        return;
      }
      if (event.target.matches('[data-as-method]')) state.methodId = event.target.value;
    });
    host.addEventListener('input', (event) => {
      // 2026-12-08：单价输入实时重算小计/合计（不重建整行，避免光标跳动）
      if (event.target.matches('[data-as-price]')) {
        const line = event.target.closest('[data-as-line]');
        const item = state.cart.get(line?.dataset.asLine);
        const value = Number(event.target.value);
        if (item && Number.isFinite(value) && value >= 0) {
          item.price = value;
          const amountNode = line?.querySelector('.as-line-amount');
          if (amountNode) amountNode.textContent = `¥${money(value * item.quantity)}`;
          const view = state.host?.querySelector('[data-as-total-view]');
          if (view) view.textContent = `¥${money(totalOf())}`;
        }
      }
    });
  };

  const load = async () => {
    if (!state.host) return;
    state.host.innerHTML = `<p class="as-loading">读取配品…</p>`;
    try {
      const data = await api.get(T.optionsApi);
      state.accessories = Array.isArray(data?.accessories) ? data.accessories : [];
      state.methods = Array.isArray(data?.paymentMethods) ? data.paymentMethods : [];
      state.methodId = state.methods[0]?.recordId || '';
      render();
    } catch (error) {
      state.host.innerHTML = `<p class="as-empty">${escapeHtml(T.loadFailed)}</p>`;
      showPageError(String(error?.message || ''));
    }
  };

  return { mount(host) { state.host = host; void load(); } };
}
