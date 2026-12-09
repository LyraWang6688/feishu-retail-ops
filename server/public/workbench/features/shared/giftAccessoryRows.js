/**
 * 「配品 / 赠品行」共用件（2026-12-09）。
 *
 * 确认单弹窗与交割单（交付 / 付款）弹窗共用同一套行结构与交互：
 * 配品行 = 下拉 + 数量 + 金额；赠品行 = 下拉 + 数量。
 *
 * `ns` = 命名空间（DOM 属性前缀）：确认单用 `correction`、交割单用 `sd`，
 * 这样两个弹窗可以共用同一份代码、各自渲染时不打架。
 */
import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';

export const loadRowOptions = async (state) => {
  if (state.options) return state.options;
  const [accessory, gift] = await Promise.all([
    api.get('/api/workbench/accessories/options').catch(() => ({ items: [] })),
    api.get('/api/workbench/accessories/gifts').catch(() => ({ items: [] })),
  ]);
  state.options = {
    accessory: Array.isArray(accessory?.items) ? accessory.items : [],
    gift: Array.isArray(gift?.items) ? gift.items : [],
  };
  return state.options;
};

const selectHtml = (kind, value, options, T) => {
  const items = (options && options[kind]) || [];
  let html = '<option value="">' + escapeHtml(T.selectPlaceholder || '请选择') + '</option>';
  for (const item of items) {
    html += '<option value="' + escapeHtml(String(item.record_id || '')) + '"'
      + (String(item.record_id || '') === String(value || '') ? ' selected' : '') + '>'
      + escapeHtml(String(item.name || '')) + '</option>';
  }
  return html;
};

export const accessoryRowHtml = (ns, row = {}, options = {}, T = {}) => '<div class="form-row sales-confirm-row" data-' + ns + '-accessory-row>'
  + '<select data-' + ns + '-accessory-name aria-label="' + escapeHtml(T.accessoryLabel || '') + '">' + selectHtml('accessory', row.accessoryRecordId, options, T) + '</select>'
  + '<input data-' + ns + '-accessory-qty inputmode="numeric" value="' + escapeHtml(String(row.quantity || 1)) + '" aria-label="' + escapeHtml(T.quantityLabel || '') + '">'
  + '<input data-' + ns + '-accessory-row-amount inputmode="decimal" value="' + escapeHtml(row.amount === undefined || row.amount === null ? '' : String(row.amount)) + '" aria-label="' + escapeHtml(T.accessoryAmountLabel || '') + '">'
  + '<button type="button" class="btn" data-' + ns + '-accessory-remove>' + escapeHtml(T.removeRow || '删除') + '</button></div>';

export const giftRowHtml = (ns, row = {}, options = {}, T = {}) => '<div class="form-row sales-confirm-row" data-' + ns + '-gift-row>'
  + '<select data-' + ns + '-gift-name aria-label="' + escapeHtml(T.giftLabel || '') + '">' + selectHtml('gift', row.accessoryRecordId, options, T) + '</select>'
  + '<input data-' + ns + '-gift-qty inputmode="numeric" value="' + escapeHtml(String(row.quantity || 1)) + '" aria-label="' + escapeHtml(T.quantityLabel || '') + '">'
  + '<button type="button" class="btn" data-' + ns + '-gift-remove>' + escapeHtml(T.removeRow || '删除') + '</button></div>';

export const accessoryTotalOfRows = (root, ns) => {
  let total = 0;
  root.querySelectorAll('[data-' + ns + '-accessory-row]').forEach((row) => {
    total += Number(row.querySelector('[data-' + ns + '-accessory-row-amount]')?.value || 0) || 0;
  });
  return Math.round(total * 100) / 100;
};

export const readAccessoryRows = (root, ns) => [...root.querySelectorAll('[data-' + ns + '-accessory-row]')].map((row) => ({
  accessoryRecordId: row.querySelector('[data-' + ns + '-accessory-name]')?.value || '',
  quantity: row.querySelector('[data-' + ns + '-accessory-qty]')?.value || '',
  amount: row.querySelector('[data-' + ns + '-accessory-row-amount]')?.value || '',
}));

export const readGiftRows = (root, ns) => [...root.querySelectorAll('[data-' + ns + '-gift-row]')].map((row) => ({
  recordId: row.querySelector('[data-' + ns + '-gift-name]')?.value || '',
  quantity: row.querySelector('[data-' + ns + '-gift-qty]')?.value || '',
}));

export const rowsText = (rows, options, kind, idKey) => (rows || [])
  .map((row) => String(row[idKey] || '').trim())
  .filter(Boolean)
  .map((id) => {
    const found = ((options && options[kind]) || []).find((item) => String(item.record_id) === String(id));
    const quantity = (rows.find((row) => String(row[idKey]) === String(id)) || {}).quantity || 1;
    return String(found?.name || '') + '×' + quantity;
  })
  .join('、');

/** 加行 / 删行 / 改金额（事件委托；每个弹窗只绑一次）。 */
export const bindRowEvents = (root, ns, { onChange, markTouched, options, T } = {}) => {
  // options 允许传函数（弹窗打开时 state.options 可能还没加载完）。
  const optionsOf = () => (typeof options === 'function' ? options() : (options || {}));
  root.addEventListener('click', (event) => {
    if (event.target.closest('[data-' + ns + '-accessory-add]')) {
      markTouched?.();
      root.querySelector('[data-' + ns + '-accessory-rows]')?.insertAdjacentHTML('beforeend', accessoryRowHtml(ns, {}, optionsOf(), T));
      onChange?.();
      return;
    }
    if (event.target.closest('[data-' + ns + '-gift-add]')) {
      markTouched?.();
      root.querySelector('[data-' + ns + '-gift-rows]')?.insertAdjacentHTML('beforeend', giftRowHtml(ns, {}, optionsOf(), T));
      onChange?.();
      return;
    }
    const accessoryRemove = event.target.closest('[data-' + ns + '-accessory-remove]');
    if (accessoryRemove) {
      markTouched?.();
      accessoryRemove.closest('[data-' + ns + '-accessory-row]')?.remove();
      onChange?.();
      return;
    }
    const giftRemove = event.target.closest('[data-' + ns + '-gift-remove]');
    if (giftRemove) {
      markTouched?.();
      giftRemove.closest('[data-' + ns + '-gift-row]')?.remove();
      onChange?.();
    }
  });
  root.addEventListener('input', (event) => {
    if (event.target.closest('[data-' + ns + '-accessory-row], [data-' + ns + '-gift-row]')) markTouched?.();
    onChange?.();
  });
};
