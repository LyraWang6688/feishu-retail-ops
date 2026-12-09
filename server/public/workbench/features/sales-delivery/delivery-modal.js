/**
 * 交割单「交付」弹窗（2026-12-09）。
 *
 * 从 index.js 抽出（模块 ≤200 行的门禁）：只做 DOM 开/关、读行、校验；
 * 网络提交仍由 index.js 的 postDelivery 负责。
 */
import { readAccessoryRows, readGiftRows } from '../shared/giftAccessoryRows.js';

let context = null;

export const openDeliveryModal = (host, next) => {
  const modal = host.querySelector('[data-sd-deliver-modal]');
  if (!modal) return;
  context = next;
  const detail = next.button?.closest('[data-sd-detail]')?.textContent || '';
  const node = modal.querySelector('[data-sd-deliver-detail]');
  if (node) node.textContent = detail.trim().replace(/\s+/g, ' ');
  ['accessory', 'gift'].forEach((kind) => {
    const rows = modal.querySelector('[data-sd-' + kind + '-rows]');
    if (rows) rows.innerHTML = '';
  });
  const error = modal.querySelector('[data-sd-deliver-error]');
  if (error) { error.textContent = ''; error.hidden = true; }
  modal.hidden = false;
};

export const closeDeliveryModal = (host) => {
  const modal = host.querySelector('[data-sd-deliver-modal]');
  if (modal) modal.hidden = true;
  context = null;
};

export const currentDeliveryContext = () => context;

export const clearDeliveryContext = () => { context = null; };

export const readDeliveryRows = (modal) => ({
  accessoryRows: readAccessoryRows(modal, 'sd'),
  giftRows: readGiftRows(modal, 'sd'),
});

export const deliveryRowsInvalid = (rows) => {
  const badAccessory = (rows.accessoryRows || []).some((row) => !row.accessoryRecordId
    || !(Number(row.quantity) > 0) || !(Number(row.amount) > 0));
  const badGift = (rows.giftRows || []).some((row) => !row.recordId || !(Number(row.quantity) > 0));
  return badAccessory || badGift;
};

export const showDeliveryError = (modal, message) => {
  const error = modal.querySelector('[data-sd-deliver-error]');
  if (error) { error.textContent = message || ''; error.hidden = !message; }
};
