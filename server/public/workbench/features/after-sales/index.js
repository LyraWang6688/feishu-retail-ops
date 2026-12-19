/**
 * 售后**扫一扫落地页** + 点动作后的**弹窗原型**（业务负责人 2026-10-29）。
 *
 * 用户路径：工作台「售后单」→ 飞书扫一扫 → 扫货品二维码 → 落到这一页：
 *   ① 读「近期（默认 14 天，后端 env 可配）、这款货品、还没售后过」的销售明细；
 *   ② 每条候选摆「销售日 / 尺码 / 总金额」；
 *   ③ 选中一条 ⇒ 那条卡片原地变成两个按钮：**换货 · 退货**；
 *   ④ 点「退货 / 换货」⇒ 弹窗（居中，样式对齐交割单页付款弹窗）。
 *
 * ⚠️ 当前是**页面原型**（业务负责人：「先把页面做好」）：
 *   确认后按动作走**表单 POST**（退货 `/submit`、换货 `/exchange/submit`）⇒ 服务端入队 + 统一 toast；
 *   源码哨兵钉住"本文件没有 api.post"。接异步写库是下一步。
 *
 * 数据来源（只读）：
 *   GET `/api/workbench/sales/after-sales/scan-candidates?productRecordId=…`（窗口吃后端默认）
 *   → `services/afterSalesScanService.js`
 */

import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { SUBMIT_PENDING_TEXT } from '../../core/ui.js';
import { AFTER_SALES_ACTIONS, AFTER_SALES_PAGE } from '../../config/afterSalesPage.js';
import { salesOrderCardHtml } from '../shared/salesOrderCard.js';

/** 选中的那条卡片 ⇒ 原地变成两个按钮（换货 / 退货）。 */
const candidateActionsHtml = () => `
  <div class="candidate-card-actions" role="group" aria-label="${escapeHtml(AFTER_SALES_PAGE.actionLabel)}">
    ${AFTER_SALES_ACTIONS.map((action) => `
      <button class="candidate-action" type="button" data-action="${escapeHtml(action.value)}"
        >${escapeHtml(action.label)}</button>`).join('')}
  </div>`;

/** 弹窗骨架（居中；确认只 toast —— 原型阶段不写库）。 */
const modalHtml = () => `
  <div class="as-modal" data-as-modal hidden>
    <div class="as-modal-backdrop" data-as-modal-close></div>
    <div class="as-modal-dialog" role="dialog" aria-modal="true" aria-label="售后操作">
      <div class="as-modal-body" data-as-modal-body></div>
      <p class="as-modal-error" data-as-modal-error hidden></p>
    </div>
  </div>
  <p class="as-toast" data-as-toast hidden role="status"></p>`;

/** 选项下拉（原型：退款方式 / 差价方式先用配置里的兜底清单；接接口后替换为统一配置）。 */
const optionsHtml = (items, selected = '') => items
  .map((item) => `<option value="${escapeHtml(item)}"${item === selected ? ' selected' : ''}>${escapeHtml(item)}</option>`)
  .join('');

/**
 * @param {HTMLElement} container 页面容器（`#after-sales-app`）
 * @param {{ productRecordId?: string, apiBase?: string }} [options]
 *   ⚠️ 这两个只给**本地预览**用（HTML 标注插件会重新宿主，URL 参数/请求源会丢）。
 */
export function mountAfterSalesPage(container, options = {}) {
  const params = new URLSearchParams(window.location.search);
  const productRecordId = String(
    options.productRecordId || params.get('productRecordId') || params.get('product_record_id') || '',
  ).trim();
  const apiBase = String(options.apiBase || '').trim();

  const productLine = container.querySelector('[data-view="after-sales-product"]');
  const status = container.querySelector('[data-view="after-sales-status"]');
  const body = container.querySelector('[data-view="after-sales-body"]');
  let selectedDetailId = '';
  let candidates = [];
  /** 当前弹窗状态：退货 {action:'return', moneyMode, method, requestId} / 换货 {action:'exchange', kind, size, method, stock} */
  let modal = null;
  /** 退款方式候选（「支付方式管理」统一配置；懒加载 + 失败标记） */
  let paymentMethods = null;
  let paymentMethodsError = false;

  const showStatus = (text, isError = false) => {
    status.textContent = text;
    status.classList.toggle('hidden', !text);
    status.classList.toggle('error', Boolean(isError));
  };

  const selectedCandidate = () => candidates.find((item) => item.sales_detail_record_id === selectedDetailId) || null;
  const modalNode = () => container.querySelector('[data-as-modal]');
  const modalBody = () => container.querySelector('[data-as-modal-body]');
  const modalError = (text) => {
    const node = container.querySelector('[data-as-modal-error]');
    if (!node) return;
    node.textContent = text || '';
    node.hidden = !text;
  };
  const toast = (text) => {
    const node = container.querySelector('[data-as-toast]');
    if (!node) return;
    node.textContent = text;
    node.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { node.hidden = true; }, 2200);
  };

  const renderCandidates = () => {
    body.innerHTML = candidates.length
      ? `<p class="candidate-hint">${escapeHtml(AFTER_SALES_PAGE.chooseHint)}</p>
         <div class="candidate-list" data-view="after-sales-candidates">${candidates
    .map((item) => salesOrderCardHtml(item.order, {
      highlightDetailId: item.sales_detail_record_id,
      actionDetailId: item.sales_detail_record_id === selectedDetailId ? item.sales_detail_record_id : '',
      actionHtml: candidateActionsHtml(),
      matchDetailId: item.sales_detail_record_id,
    }))
    .join('')}</div>
         ${modalHtml()}`
      : '';
  };

  /** 尺码卡（销售扫码页同一套：一行 4 个码、整块 ≥44px、选中高亮）。 */
  const sizeChipsHtml = (items) => items.map((item) => {
    const size = Number(item.size ?? item);
    if (!Number.isFinite(size)) return '';
    const states = Array.isArray(item.states) ? item.states : [];
    const tags = states.map((state) => '<span class="as-size-state">' + escapeHtml(state.label) + '</span>').join('');
    const onlySample = states.length === 1 && states[0].key === AFTER_SALES_PAGE.sampleStateKey;
    return '<button class="as-size-chip' + (Number(modal.size) === Number(size) ? ' active' : '')
      + '" type="button" data-as-size-value="' + escapeHtml(String(size))
      + '" data-as-sample-only="' + (onlySample ? '1' : '0') + '">'
      + escapeHtml(String(size)) + ' 码' + tags + '</button>';
  }).join('');

  /** 换尺码：按销售扫码页口径摆三组（现货 / 预定 / 特殊码折叠）。 */
  const sizeGroupsHtml = () => {
    if (modal.stockError) return `<p class="as-modal-error">${escapeHtml(AFTER_SALES_PAGE.sizesFailed)}</p>`;
    if (!modal.stock) return `<p class="as-hint">${escapeHtml(AFTER_SALES_PAGE.sizesLoading)}</p>`;
    const { inStock = [], reserve = [], special = [] } = modal.stock;
    return `
      <fieldset class="as-size-group">
        <legend class="as-size-legend"><span>${escapeHtml(AFTER_SALES_PAGE.sizeGroupInStock)}</span><span class="tag tag-info">${escapeHtml(AFTER_SALES_PAGE.areaTagInStock)}</span></legend>
        <div class="as-size-chips">${inStock.length ? sizeChipsHtml(inStock) : `<span class="as-hint">—</span>`}</div>
      </fieldset>
      <fieldset class="as-size-group">
        <legend class="as-size-legend"><span>${escapeHtml(AFTER_SALES_PAGE.sizeGroupReserve)}</span><span class="tag tag-warning">${escapeHtml(AFTER_SALES_PAGE.areaTagReserve)}</span></legend>
        <div class="as-size-chips">${reserve.length ? sizeChipsHtml(reserve) : `<span class="as-hint">—</span>`}</div>
      </fieldset>
      ${special.length ? `
      <details class="as-size-group as-size-fold">
        <summary class="as-size-legend"><span>${escapeHtml(AFTER_SALES_PAGE.sizeGroupSpecial)}</span><span class="tag tag-warning">${escapeHtml(String(special.length))}</span></summary>
        <div class="as-size-chips">${sizeChipsHtml(special)}</div>
      </details>` : ''}` + samplePromotionHtml();
  };

  /** 换尺码选到「只有样品」时，要求选另一个有门盒库存的尺码补样品。 */
  const samplePromotionHtml = () => {
    if (!modal?.sampleOnly) return '';
    const candidates = (modal.stock?.sampleCandidates || [])
      .map((size) => String(size))
      .filter((size) => size !== String(modal.size));
    if (!candidates.length) {
      return '<p class="as-modal-error">' + escapeHtml(AFTER_SALES_PAGE.samplePromotionUnavailable) + '</p>';
    }
    const options = candidates.map((size) => {
      const value = productRecordId + ':' + size;
      return '<option value="' + escapeHtml(value) + '"'
        + (String(modal.samplePromotionSize) === value ? ' selected' : '') + '>' + escapeHtml(size) + ' 码</option>';
    }).join('');
    return '<label class="as-modal-line as-modal-field"><span class="as-modal-label">'
      + escapeHtml(AFTER_SALES_PAGE.samplePromotionLabel)
      + '</span><select class="as-modal-select" data-as-sample-size><option value="">'
      + escapeHtml(AFTER_SALES_PAGE.select) + '</option>' + options + '</select></label>';
  };

  /** ⭐ 2026-12-03：换尺码的「确认」只在所有操作都做完后出现（加载中/失败/未选码/样品未补样品 ⇒ 不渲染）。 */
  const exchangeReady = () => {
    if (modal?.action !== 'exchange' || modal.kind !== 'same') return false;
    if (modal.stockError || !modal.stock) return false;
    if (!modal.size) return false;
    if (!modal.sampleOnly) return true;
    const candidates = (modal.stock.sampleCandidates || [])
      .map((size) => String(size))
      .filter((size) => size !== String(modal.size));
    return Boolean(candidates.length && modal.samplePromotionSize);
  };

  /** 读「这一款」的尺码分组（销售扫码页口径；只读接口）。 */
  const loadStockSizes = async () => {
    if (!modal || modal.action !== 'exchange' || modal.kind !== 'same') return;
    if (modal.stock || modal.stockError) return;
    try {
      const originalSize = Number(selectedCandidate()?.size || 0);
      const query = new URLSearchParams({ productRecordId });
      if (originalSize > 0) query.set('originalSize', String(originalSize));
      const data = await api.get(`${apiBase}${AFTER_SALES_PAGE.stockSizesApi}?${query.toString()}`);
      if (!modal) return;
      modal.stock = data?.groups || {};
    } catch {
      if (!modal) return;
      modal.stockError = true;
    }
    if (modal) renderModal();
  };

  /** 读退款方式候选（唯一数据源 =「支付方式管理」；走统一配置缓存）。 */
  const loadPaymentMethods = async () => {
    if (paymentMethods || paymentMethodsError) return;
    try {
      const data = await api.get(`${apiBase}${AFTER_SALES_PAGE.paymentMethodsApi}?${AFTER_SALES_PAGE.refundMethodsQuery}`);
      paymentMethods = Array.isArray(data?.items) ? data.items : [];
    } catch {
      paymentMethodsError = true;
    }
    if (modal?.action === 'return') renderModal();
  };

  /** 换款式：扫新鞋 → 跳销售扫码页（flow=afterSalesExchange + 售后上下文）。 */
  const startExchangeScan = async () => {
    const candidate = selectedCandidate();
    if (!candidate) return;
    modalError('');
    try {
      const { scanCodeRaw } = await import('../scan/launch.js');
      const raw = String(await scanCodeRaw('after_sales_exchange') || '').trim();
      let recordId = '';
      try {
        const url = new URL(raw, window.location.origin);
        const match = url.pathname.match(/^\/r\/([^/]+)/);
        if (match) recordId = decodeURIComponent(match[1]);
      } catch { /* raw id below */ }
      if (!recordId && /^[A-Za-z0-9_-]+$/.test(raw)) recordId = raw;
      if (!recordId) { modalError(AFTER_SALES_PAGE.exchangeScanFailed); return; }
      const requestId = (globalThis.crypto?.randomUUID?.() || '').toString();
      const query = new URLSearchParams({
        from: AFTER_SALES_PAGE.exchangeRealm,
        flow: 'afterSalesExchange',
        requestId,
        salesEntryRecordId: String(candidate.sales_entry_record_id || ''),
        detailRecordId: String(candidate.sales_detail_record_id || ''),
        originalAmount: String(candidate.actual_amount ?? ''),
        productRecordId: String(productRecordId || ''),
      });
      window.location.href = `/r/${encodeURIComponent(recordId)}?${query.toString()}`;
    } catch (error) {
      if (/cancel/i.test(String(error?.errMsg || error?.message || ''))) return;
      modalError(AFTER_SALES_PAGE.exchangeScanFailed);
    }
  };

  /** 弹窗内容（按动作 / 子状态渲染）。 */
  const renderModal = () => {
    const node = modalNode();
    if (!node || !modal) return;
    const item = selectedCandidate() || {};
    const host = modalBody();
    if (modal.action === 'return') {
      // ⭐ 2026-11-08：退货 = **原生表单 POST**（服务端同步校验 → 入队 → 303 统一 toast）——
      //   金额只读、由服务端按销售明细金额写；页面不传金额。
      const methodOptions = paymentMethodsError
        ? `<option value="">${escapeHtml(AFTER_SALES_PAGE.paymentMethodsFailed)}</option>`
        : optionsHtml(paymentMethods || [], modal.method);
      const partialNoticeText = String(AFTER_SALES_PAGE.partialNotice)
        .replace('{paid}', String(modal.settlement?.paidAmount ?? 0))
        .replace('{refund}', String(modal.settlement?.refundAmount ?? 0));
      host.innerHTML = `
        <form class="as-return-form" method="post" action="${escapeHtml(apiBase + AFTER_SALES_PAGE.submitApi)}" data-as-return-form>
          <input type="hidden" name="requestId" value="${escapeHtml(modal.requestId || '')}">
          <input type="hidden" name="salesEntryRecordId" value="${escapeHtml(item.sales_entry_record_id || '')}">
          <input type="hidden" name="detailRecordId" value="${escapeHtml(item.sales_detail_record_id || '')}">
          <input type="hidden" name="productRecordId" value="${escapeHtml(productRecordId)}">
          <input type="hidden" name="moneyMode" value="${escapeHtml(modal.moneyMode || '')}">
          <p class="as-modal-note" data-as-zero-note${modal.zeroAmount ? '' : ' style="display:none"'}>${escapeHtml(AFTER_SALES_PAGE.zeroAmountNotice)}</p>
          <p class="as-modal-note" data-as-unpaid-note${modal.unpaid ? '' : ' style="display:none"'}>${escapeHtml(AFTER_SALES_PAGE.unpaidNotice)}</p>
          <p class="as-modal-note" data-as-partial-note${modal.partial ? '' : ' style="display:none"'}>${escapeHtml(partialNoticeText)}</p>
          <div class="as-modal-line as-modal-field"${modal.hideMoney ? ' style="display:none"' : ''}>
            <div class="as-segmented" role="group" aria-label="${escapeHtml(AFTER_SALES_PAGE.returnModeLabel)}">
              <button class="as-segment${modal.moneyMode === 'refund' ? ' active' : ''}" type="button" data-as-money-mode="refund">${escapeHtml(AFTER_SALES_PAGE.returnRefund)}</button>
              <button class="as-segment${modal.moneyMode === 'retained' ? ' active' : ''}" type="button" data-as-money-mode="retained">${escapeHtml(AFTER_SALES_PAGE.returnRetain)}</button>
            </div>
          </div>
          ${modal.moneyMode === 'refund' && !modal.hideMoney ? `
          <div class="as-modal-line as-modal-field">
            <span class="as-modal-label">${escapeHtml(AFTER_SALES_PAGE.returnMethodLabel)}</span>
            <select class="as-modal-select" name="paymentMethod" data-as-method>
              <option value=""${modal.method ? '' : ' selected'}>${escapeHtml(AFTER_SALES_PAGE.select)}</option>
              ${methodOptions}
            </select>
          </div>` : ''}
          <button class="btn btn-primary as-submit" type="submit"${!modal.hideMoney && paymentMethodsError ? ' disabled' : ''}>${escapeHtml(AFTER_SALES_PAGE.confirm)}</button>
        </form>`;
      if (!modal.hideMoney) void loadPaymentMethods();
    } else {
      host.innerHTML = `
        <form class="as-exchange-form" method="post" action="${escapeHtml(apiBase + AFTER_SALES_PAGE.exchangeSubmitApi)}" data-as-exchange-form>
          <input type="hidden" name="requestId" value="${escapeHtml(modal.requestId || '')}">
          <input type="hidden" name="salesEntryRecordId" value="${escapeHtml(selectedCandidate()?.sales_entry_record_id || '')}">
          <input type="hidden" name="detailRecordId" value="${escapeHtml(selectedCandidate()?.sales_detail_record_id || '')}">
          <input type="hidden" name="productRecordId" value="${escapeHtml(productRecordId)}">
          <input type="hidden" name="scenario" value="same">
          <input type="hidden" name="newSize" value="${escapeHtml(modal.size || '')}">
          <input type="hidden" name="samplePromotionSize" value="${escapeHtml(modal.samplePromotionSize || '')}">
          <div class="as-modal-line as-modal-field">
            <div class="as-segmented" role="group" aria-label="${escapeHtml(AFTER_SALES_PAGE.exchangeModeLabel)}">
              <button class="as-segment${modal.kind === 'same' ? ' active' : ''}" type="button" data-as-exchange-kind="same">${escapeHtml(AFTER_SALES_PAGE.exchangeSameItem)}</button>
              <button class="as-segment${modal.kind === 'new' ? ' active' : ''}" type="button" data-as-exchange-kind="new">${escapeHtml(AFTER_SALES_PAGE.exchangeNewItem)}</button>
            </div>
          </div>
          ${modal.kind === 'same' ? `${sizeGroupsHtml()}
          ${exchangeReady() ? `<button class="btn btn-primary as-submit" type="submit">${escapeHtml(AFTER_SALES_PAGE.confirm)}</button>` : ''}` : ''}
        </form>`;

    }
  };

  const openModal = (action) => {
    if (!selectedCandidate()) return;
    // 2026-11-26：按候选的结算预览决定「钱怎么走」——0 元 / 未收款只退货，不进入钱选项。
    const candidate = selectedCandidate();
    const settlement = candidate?.settlement || null;
    const zeroAmount = Number(candidate?.actual_amount || 0) === 0;
    const unpaid = settlement?.rule === 'unpaid';
    const partial = settlement?.rule === 'partial';
    const hideMoney = zeroAmount || unpaid;
    modal = action === 'return'
      ? {
        action: 'return', moneyMode: hideMoney ? 'retained' : '', zeroAmount, settlement,
        unpaid, partial, hideMoney, method: '',
        requestId: (globalThis.crypto?.randomUUID?.() || '').toString(),
      }
      : {
        action: 'exchange', kind: '', size: '', method: '', scanned: false,
        sampleOnly: false, samplePromotionSize: '',
        requestId: (globalThis.crypto?.randomUUID?.() || '').toString(),
      };
    modalError('');
    renderModal();
    const node = modalNode();
    if (node) node.hidden = false;
    if (action === 'return' && !zeroAmount) void loadPaymentMethods();
  };

  const closeModal = () => {
    const node = modalNode();
    if (node) node.hidden = true;
    modal = null;
  };

  // 换货（换尺码）表单提交校验 + 统一 pending 文案
  container.addEventListener('submit', (event) => {
    const exchangeForm = event.target.closest('[data-as-exchange-form]');
    if (exchangeForm && modal?.action === 'exchange') {
      if (modal.kind !== 'same') {
        event.preventDefault();
        modalError(AFTER_SALES_PAGE.exchangeModeRequired);
        return;
      }
      if (!modal.size) {
        event.preventDefault();
        modalError(AFTER_SALES_PAGE.exchangeSizeLabel);
        return;
      }
      if (modal.sampleOnly && !modal.samplePromotionSize) {
        event.preventDefault();
        modalError(AFTER_SALES_PAGE.samplePromotionRequired);
        return;
      }
      const button = exchangeForm.querySelector('button[type="submit"]');
      if (button) { button.disabled = true; button.textContent = SUBMIT_PENDING_TEXT; }
      return;
    }
  });

  // 换尺码选到样品时，把补样品尺码写回隐藏字段（select 的 change 不会进 click 处理）。
  container.addEventListener('change', (event) => {
    const sampleSize = event.target.closest('[data-as-sample-size]');
    if (!sampleSize || modal?.action !== 'exchange') return;
    modal.samplePromotionSize = sampleSize.value;
    const hidden = container.querySelector('[data-as-exchange-form] input[name="samplePromotionSize"]');
    if (hidden) hidden.value = modal.samplePromotionSize;
    renderModal();
  });

  // 退货表单提交校验（浏览器原生提交；这里只补"退款必须选方式"那一道人话）
  container.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-as-return-form]');
    if (!form || !modal || modal.action !== 'return') return;
    if (!modal.moneyMode) {
      event.preventDefault();
      modalError(AFTER_SALES_PAGE.returnModeLabel);
      return;
    }
    const methodSelect = form.querySelector('[data-as-method]');
    if (modal.moneyMode === 'refund' && methodSelect) {
      modal.method = methodSelect.value;
      if (!modal.method) {
        event.preventDefault();
        modalError(AFTER_SALES_PAGE.returnMethodLabel);
        return;
      }
    }
    // 防止连点重复提交：原生表单提交后页面会跳走，这里禁用按钮 **并改文案** ——
    // 服务端准备 payload 可能要十几秒（读飞书），只置灰不变文案会被当成"点了没反应"（2026-11-11 反馈）。
    const button = form.querySelector('button[type="submit"]');
    if (button) {
      button.disabled = true;
      button.textContent = SUBMIT_PENDING_TEXT;
    }
  });

  container.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]');
    if (action) {
      openModal(action.dataset.action);
      return;
    }
    const candidate = event.target.closest('[data-as-match]');
    if (candidate) {
      selectedDetailId = candidate.dataset.asMatch || '';
      showStatus('');
      renderCandidates();
      return;
    }
    if (event.target.closest('[data-as-modal-close]')) { closeModal(); return; }
    // ⭐ 2026-11-11 真机：换货表单的「确认」按钮点击**冒泡到这里**，被下面老的"原型 toast"逻辑
    //    closeModal + toast 截胡 ⇒ 原生表单提交没发生（页面停在售后页、没跳工作台）。
    //    ⇒ 换货表单的提交按钮交给浏览器原生 submit（服务端 303 统一 toast + 回工作台）。
    if (event.target.closest('[data-as-exchange-form] button[type="submit"]')) return;
    const mode = event.target.closest('[data-as-money-mode]');
    if (mode && modal?.action === 'return') {
      modal.moneyMode = mode.dataset.asMoneyMode;
      const hidden = container.querySelector('[data-as-return-form] input[name="moneyMode"]');
      if (hidden) hidden.value = modal.moneyMode;
      renderModal();
      return;
    }
    const kind = event.target.closest('[data-as-exchange-kind]');
    if (kind && modal?.action === 'exchange') {
      // ⭐ 2026-10-29（配置化流程）：换款式 = **跳销售扫码页**（flow=afterSalesExchange）——
      //   先扫新鞋的货品码，再带售后上下文（原单 / 原明细 / 原金额 / requestId）过去；
      //   那边的货品页按 flow 配置隐藏"加一双"和金额输入（页面不写 if）。
      if (kind.dataset.asExchangeKind === 'new') {
        void startExchangeScan();
        return;
      }
      modal.kind = kind.dataset.asExchangeKind;
      modal.size = '';
      modal.sampleOnly = false;
      modal.samplePromotionSize = '';
      renderModal();
      if (modal.kind === 'same') void loadStockSizes();
      return;
    }
    const sizeChip = event.target.closest('[data-as-size-value]');
    if (sizeChip && modal?.action === 'exchange' && modal.kind === 'same') {
      modal.size = sizeChip.dataset.asSizeValue;
      modal.sampleOnly = sizeChip.dataset.asSampleOnly === '1';
      modal.samplePromotionSize = '';
      renderModal();
      return;
    }
    const sampleSize = event.target.closest('[data-as-sample-size]');
    if (sampleSize && modal?.action === 'exchange') {
      modal.samplePromotionSize = sampleSize.value;
      const hidden = container.querySelector('[data-as-exchange-form] input[name="samplePromotionSize"]');
      if (hidden) hidden.value = modal.samplePromotionSize;
      return;
    }
    if (event.target.closest('[data-as-scan]')) {
      if (!modal) return;
      modal.scanned = true;
      renderModal();
      return;
    }
    // 🔴 2026-11-11：**只有换货弹窗**才走下面这段换货校验。
    //    改前这里没有 action 守卫 ⇒ 退货弹窗里点「确认」也会掉进这段，
    //    在确认按钮下面弹出「怎么换」（线上截图）。
    if (modal?.action !== 'exchange') return;
    if (modal.kind !== 'same' && modal.kind !== 'new') {
      modalError(AFTER_SALES_PAGE.exchangeModeRequired);
      return;
    }
    if (modal.kind === 'same') {
      const select = container.querySelector('[data-as-size]');
      if (select) modal.size = select.value;
      if (!modal.size) { modalError(AFTER_SALES_PAGE.exchangeSizeLabel); return; }
    } else {
      if (!modal.scanned) { modalError(AFTER_SALES_PAGE.exchangeScan); return; }
      const newPrice = Number(AFTER_SALES_PAGE.demoNewItem.price);
      const diff = newPrice - Number(selectedCandidate()?.actual_amount || 0);
      if (Math.abs(diff) >= 0.005) {
        const select = container.querySelector('[data-as-method]');
        if (select) modal.method = select.value;
        if (!modal.method) { modalError(AFTER_SALES_PAGE.exchangeDiffMethodLabel); return; }
      }
    }
  });

  if (!productRecordId) {
    if (productLine) productLine.textContent = AFTER_SALES_PAGE.productMissing;
    showStatus(AFTER_SALES_PAGE.productMissing, true);
    return;
  }
  if (productLine) productLine.textContent = AFTER_SALES_PAGE.productLoading;
  const errText = String(params.get('err') || '').trim();
  showStatus(errText || AFTER_SALES_PAGE.loading, Boolean(errText));

  const query = new URLSearchParams({
    productRecordId,
  });
  const loadCandidates = () => api.get(`${apiBase}${AFTER_SALES_PAGE.scanCandidatesApi}?${query}`)
    .then((data) => {
      const product = data?.product || {};
      const productText = [product.item_no || product.number, product.color].filter(Boolean).join(' · ')
        + (product.delisted ? `（${product.delisted_label || '已下架'}）` : '');
      if (productLine) productLine.textContent = productText;
      candidates = Array.isArray(data?.candidates) ? data.candidates : [];
      if (!candidates.length) {
        showStatus(AFTER_SALES_PAGE.empty);
        renderCandidates();
        return;
      }
      showStatus('');
      renderCandidates();
    })
    .catch(() => {
      if (productLine) productLine.textContent = '';
      showStatus(AFTER_SALES_PAGE.failed, true);
    });
  loadCandidates();
}
