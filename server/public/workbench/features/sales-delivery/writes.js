/**
 * 交割单两个写操作（交付 / 收款）的网络编排（2026-12-09）。
 *
 * 从 index.js 抽出（模块 ≤200 行门禁）：只包 api.post + 轮询 + toast，
 * 行（配品/赠品）随 payload 一起提交。
 */
import { api } from '../../core/api-client.js';
import { describeError } from '../../core/ui.js';
import { requestId, showToast, waitJob } from './ui-feedback.js';
import { closePaymentModal } from './payment-modal.js';

export const createDeliveryWriters = ({ host, state, busy, skuLock, T, load }) => {
  async function postDelivery(salesEntryRecordId, detailRecordId, sku, button, rows = {}) {
    const key = 'delivery:' + detailRecordId;
    if (!salesEntryRecordId || !detailRecordId || busy.has(key) || skuLock.has(sku)) return;
    busy.add(key);
    skuLock.add(sku);
    button.disabled = true;
    skuLock.apply();
    try {
      const queued = await api.post('/api/workbench/sales/delivery/deliveries', {
        salesEntryRecordId, detailRecordIds: [detailRecordId],
        accessoryRows: rows.accessoryRows || [], giftRows: rows.giftRows || [],
        requestId: requestId(),
      });
      showToast(state.submitToastText);
      await waitJob(api, queued.jobId, {
        onSuccess: async () => { skuLock.delete(sku); busy.delete(key); await load(); },
        onFailure: async (message) => { skuLock.delete(sku); busy.delete(key); showToast(message || T.loadFailed); await load(); },
        onTimeout: () => showToast(T.stillWriting), intervalMs: state.jobPoll?.intervalMs, timeoutMs: state.jobPoll?.timeoutMs,
      });
    } catch (error) {
      showToast(describeError(error));
      skuLock.delete(sku);
      busy.delete(key);
      skuLock.apply();
    }
  }

  async function postPayment(card, payments, confirmButton, rows = {}) {
    const key = 'payment:' + (card?.dataset.sdEntry || '');
    if (!card || busy.has(key)) return;
    busy.add(key);
    confirmButton.disabled = true;
    try {
      const queued = await api.post('/api/workbench/sales/delivery/payments', {
        salesEntryRecordId: card.dataset.sdEntry,
        // 2026-12-08：多种收款方式；2026-12-09：合计 ≤ 应收，差额留未收
        payments,
        accessoryRows: rows.accessoryRows || [], giftRows: rows.giftRows || [],
        requestId: requestId(),
      });
      closePaymentModal(host);
      showToast(state.submitToastText);
      await waitJob(api, queued.jobId, {
        onSuccess: async () => { await load(); busy.delete(key); },
        onFailure: (message) => { showToast(message || T.loadFailed); busy.delete(key); },
        onTimeout: () => showToast(T.stillWriting), intervalMs: state.jobPoll?.intervalMs, timeoutMs: state.jobPoll?.timeoutMs,
      });
    } catch (error) {
      showToast(describeError(error));
      busy.delete(key);
      confirmButton.disabled = false;
    }
  }

  return { postDelivery, postPayment };
};
