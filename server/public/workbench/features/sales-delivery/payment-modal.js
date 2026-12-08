/** 付款确认弹窗：多行（方式 + 金额），合计必须等于待收。 */
import { formatMoney } from './format.js';

const rowsOf = (modal) => [...modal.querySelectorAll('[data-sd-pay-row]')];
const amountOf = (row) => Number(String(row.querySelector('[data-sd-modal-amount]')?.value || '').replace(/[^\d.]/g, ''));
const pendingOf = (card) => Number(card?.dataset.sdPending || 0);

const refreshRows = (modal) => {
  const rows = rowsOf(modal);
  rows.forEach((row, index) => {
    const remove = row.querySelector('[data-sd-modal-remove]');
    if (remove) remove.hidden = rows.length <= 1 || index === 0;
  });
};

export const readPayments = (modal) => rowsOf(modal).map((row) => ({
  method: String(row.querySelector('[data-sd-modal-method]')?.value || '').trim(),
  amount: amountOf(row),
}));

export const syncPaymentModal = (modal, card, T) => {
  if (!modal) return false;
  const pending = pendingOf(card);
  const payments = readPayments(modal);
  const total = payments.reduce((sum, item) => sum + (Number.isFinite(item.amount) ? item.amount : 0), 0);
  const bad = payments.some((item) => !item.method || !Number.isFinite(item.amount) || item.amount <= 0 || !/^\d+(\.\d{1,2})?$/.test(String(item.amount)));
  const equal = Math.abs(total - pending) < 0.005;
  const summary = modal.querySelector('[data-sd-modal-summary]');
  if (summary) summary.textContent = `${T.forms.paymentSummary.replace('{pending}', formatMoney(pending)).replace('{total}', formatMoney(total))}`;
  const errorNode = modal.querySelector('[data-sd-modal-error]');
  const message = bad ? T.forms.paymentAmountInvalid : (equal ? '' : T.forms.paymentMismatch.replace('{amount}', formatMoney(pending)));
  if (errorNode) { errorNode.textContent = message; errorNode.hidden = !message; }
  const confirm = modal.querySelector('[data-sd-modal-confirm]');
  if (confirm) confirm.disabled = Boolean(message);
  return !message;
};

export const openPaymentModal = (container, card, T) => {
  const modal = container.querySelector('[data-sd-modal]');
  if (!modal || !card) return;
  const rows = rowsOf(modal);
  rows.slice(1).forEach((row) => row.remove());
  const first = rowsOf(modal)[0];
  if (first) {
    const input = first.querySelector('[data-sd-modal-amount]');
    if (input) input.value = formatMoney(pendingOf(card));
    const select = first.querySelector('[data-sd-modal-method]');
    if (select) select.selectedIndex = 0;
  }
  refreshRows(modal);
  modal.hidden = false;
  syncPaymentModal(modal, card, T);
  first?.querySelector('[data-sd-modal-amount]')?.focus?.();
};

export const addPaymentRow = (modal) => {
  if (!modal) return;
  const rows = rowsOf(modal);
  const last = rows[rows.length - 1];
  if (!last) return;
  const copy = last.cloneNode(true);
  const input = copy.querySelector('[data-sd-modal-amount]');
  if (input) input.value = '';
  const select = copy.querySelector('[data-sd-modal-method]');
  if (select) select.selectedIndex = 0;
  last.after(copy);
  refreshRows(modal);
  input?.focus?.();
};

export const closePaymentModal = (container) => {
  const modal = container.querySelector('[data-sd-modal]');
  if (modal) modal.hidden = true;
};

/** 弹窗内的增删行：返回 true 表示这次点击已被处理。 */
export const handlePaymentRowClick = (event, { T, card }) => {
  const add = event.target.closest('[data-sd-modal-add]');
  if (add) {
    const modal = add.closest('[data-sd-modal]');
    addPaymentRow(modal);
    syncPaymentModal(modal, card, T);
    return true;
  }
  const removeRow = event.target.closest('[data-sd-modal-remove]');
  if (removeRow) {
    const modal = removeRow.closest('[data-sd-modal]');
    removeRow.closest('[data-sd-pay-row]')?.remove();
    syncPaymentModal(modal, card, T);
    return true;
  }
  return false;
};