/**
 * 确认单弹窗「配品 / 赠品行」的纯前端件（2026-12-09）。
 *
 * 从 `sales-confirm/index.js` 抽出（文件大小门禁：既有文件净增 ≤ 100 行）。
 * 只做：候选加载 / 行 HTML / 读行 / 合计 / 增删行事件 —— **不碰页面其他状态**。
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
  let html = '<option value="">' + escapeHtml(T.selectPlaceholder) + '</option>';
  for (const item of items) {
    html += '<option value="' + escapeHtml(String(item.record_id || '')) + '"'
      + (String(item.record_id || '') === String(value || '') ? ' selected' : '') + '>'
      + escapeHtml(String(item.name || '')) + '</option>';
  }
  return html;
};

export const accessoryRowHtml = (row = {}, options = {}, T = {}) => '<div class="form-row sales-confirm-row" data-correction-accessory-row>'
  + '<select data-correction-accessory-name aria-label="' + escapeHtml(T.accessoryLabel || '') + '">' + selectHtml('accessory', row.accessoryRecordId, options, T) + '</select>'
  + '<input data-correction-accessory-qty inputmode="numeric" value="' + escapeHtml(String(row.quantity || 1)) + '" aria-label="' + escapeHtml(T.quantityLabel || '') + '">'
  + '<input data-correction-accessory-row-amount inputmode="decimal" value="' + escapeHtml(row.amount === undefined || row.amount === null ? '' : String(row.amount)) + '" aria-label="' + escapeHtml(T.accessoryAmountLabel || '') + '">'
  + '<button type="button" class="btn" data-correction-accessory-remove>' + escapeHtml(T.removeRow || '') + '</button></div>';

export const giftRowHtml = (row = {}, options = {}, T = {}) => '<div class="form-row sales-confirm-row" data-correction-gift-row>'
  + '<select data-correction-gift-name aria-label="' + escapeHtml(T.giftLabel || '') + '">' + selectHtml('gift', row.accessoryRecordId, options, T) + '</select>'
  + '<input data-correction-gift-qty inputmode="numeric" value="' + escapeHtml(String(row.quantity || 1)) + '" aria-label="' + escapeHtml(T.quantityLabel || '') + '">'
  + '<button type="button" class="btn" data-correction-gift-remove>' + escapeHtml(T.removeRow || '') + '</button></div>';

export const accessoryTotalOfRows = (modalBody) => {
  let total = 0;
  modalBody.querySelectorAll('[data-correction-accessory-row]').forEach((row) => {
    total += Number(row.querySelector('[data-correction-accessory-row-amount]')?.value || 0) || 0;
  });
  return Math.round(total * 100) / 100;
};

export const readAccessoryRows = (modalBody) => [...modalBody.querySelectorAll('[data-correction-accessory-row]')].map((row) => ({
  accessoryRecordId: row.querySelector('[data-correction-accessory-name]')?.value || '',
  quantity: row.querySelector('[data-correction-accessory-qty]')?.value || '',
  amount: row.querySelector('[data-correction-accessory-row-amount]')?.value || '',
}));

export const readGiftRows = (modalBody) => [...modalBody.querySelectorAll('[data-correction-gift-row]')].map((row) => ({
  recordId: row.querySelector('[data-correction-gift-name]')?.value || '',
  quantity: row.querySelector('[data-correction-gift-qty]')?.value || '',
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

export const bindRowEvents = (modalBody, { onChange, markTouched } = {}) => {
  modalBody.addEventListener('click', (event) => {
    if (event.target.closest('[data-correction-accessory-add]')) {
      markTouched?.();
      modalBody.querySelector('[data-correction-accessory-rows]')?.insertAdjacentHTML('beforeend', accessoryRowHtml({}));
      onChange?.();
      return;
    }
    if (event.target.closest('[data-correction-gift-add]')) {
      markTouched?.();
      modalBody.querySelector('[data-correction-gift-rows]')?.insertAdjacentHTML('beforeend', giftRowHtml({}));
      onChange?.();
      return;
    }
    const accessoryRemove = event.target.closest('[data-correction-accessory-remove]');
    if (accessoryRemove) {
      markTouched?.();
      accessoryRemove.closest('[data-correction-accessory-row]')?.remove();
      onChange?.();
      return;
    }
    const giftRemove = event.target.closest('[data-correction-gift-remove]');
    if (giftRemove) {
      markTouched?.();
      giftRemove.closest('[data-correction-gift-row]')?.remove();
      onChange?.();
    }
  });
  modalBody.addEventListener('input', (event) => {
    if (event.target.closest('[data-correction-accessory-row], [data-correction-gift-row]')) markTouched?.();
    onChange?.();
  });
};
