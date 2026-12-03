/** 已留存「抵扣」入口：扫码 → 带上下文跳鞋类扫码页。 */
import { scanCodeRaw } from '../scan/launch.js';
import { requestId, showToast } from './ui-feedback.js';

export async function startDeductionScan(button, texts) {
  const retainedPaymentRecordId = String(button?.dataset.sdDeduct || '').trim();
  const salesEntryRecordId = String(button?.dataset.sdDeductEntry || '').trim();
  const retainedAmount = String(button?.dataset.sdDeductAmount || '').trim();
  if (!retainedPaymentRecordId || !salesEntryRecordId || !retainedAmount) return;
  try {
    const raw = String(await scanCodeRaw(texts.deductRealm) || '').trim();
    let recordId = '';
    try {
      const url = new URL(raw, window.location.origin);
      const match = url.pathname.match(/^\/r\/([^/]+)/);
      if (match) recordId = decodeURIComponent(match[1]);
    } catch { /* raw id below */ }
    if (!recordId && /^[A-Za-z0-9_-]+$/.test(raw)) recordId = raw;
    if (!recordId) { showToast(texts.deductScanFailed); return; }
    const query = new URLSearchParams({
      from: 'sales',
      flow: texts.deductFlow,
      requestId: requestId(),
      retainedPaymentRecordId,
      retainedSalesEntryRecordId: salesEntryRecordId,
      retainedAmount,
    });
    window.location.href = `/r/${encodeURIComponent(recordId)}?${query.toString()}`;
  } catch (error) {
    if (/cancel/i.test(String(error?.errMsg || error?.message || ''))) return;
    showToast(texts.deductScanFailed);
  }
}
