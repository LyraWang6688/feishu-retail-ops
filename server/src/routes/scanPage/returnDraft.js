'use strict';

/** 退货扫码当前页草稿（数量 + 金额）—— 落现有 scan_sessions，不新建存储。 */
const installScanPageReturnDraftRoutes = ({ router, ctx }) => {
  const {
    config, sessionIdOf, writeReturnDraft, clearReturnDraft, logInfo, logWarn,
  } = ctx;
  router.post(`${config.route.recordPath}/return-draft`, async (req, res) => {
    const startedAt = Date.now();
    const body = req.body || {};
    const productRecordId = String(body.product_record_id || '').trim();
    const entries = Array.isArray(body.entries) ? body.entries : [];
    const amount = body.amount_cents === null || body.amount_cents === undefined
      ? null : Number(body.amount_cents);
    const returnReason = String(body.return_reason || '');
    const reasonMax = Number(config.returnForm.returnReasonMaxLength) || 200;
    const rawAmountSource = String(body.amount_source || '');
    const amountSource = rawAmountSource === 'auto' || rawAmountSource === 'manual'
      ? rawAmountSource : (amount !== null ? 'manual' : 'auto');
    if (Number(body.version) !== Number(config.returnForm.draftVersion || 1)
      || (!productRecordId && entries.length)
      || entries.length > 100
      || returnReason.length > reasonMax
      || (rawAmountSource && rawAmountSource !== 'auto' && rawAmountSource !== 'manual')
      || (amount !== null && (!Number.isInteger(amount) || amount < 0))) {
      return res.status(400).json({ success: false, error: 'invalid_return_draft' });
    }
    const normalized = [];
    for (const entry of entries) {
      const size = Number(entry?.size);
      const quantity = Number(entry?.quantity);
      if (!Number.isInteger(size) || size <= 0 || !Number.isInteger(quantity) || quantity <= 0 || quantity > 999) {
        return res.status(400).json({ success: false, error: 'invalid_return_draft' });
      }
      normalized.push({ size, quantity });
    }
    try {
      const saved = await writeReturnDraft(sessionIdOf(req), {
        version: Number(config.returnForm.draftVersion || 1),
        product_record_id: productRecordId,
        entries: normalized,
        amount_cents: amount,
        amount_source: amountSource,
        return_reason: returnReason,
      });
      if (!saved) {
        await clearReturnDraft(sessionIdOf(req));
        logInfo('scan.return_draft.cleared', {
          request_id: req.requestId, product_record_id: productRecordId,
        });
        return res.json({ success: true, cleared: true, savedAt: '' });
      }
      logInfo('scan.return_draft.saved', {
        request_id: req.requestId,
        product_record_id: productRecordId,
        entries: normalized.length,
        amount_cents: amount,
        duration_ms: Date.now() - startedAt,
      });
      return res.json({ success: true, savedAt: saved.saved_at });
    } catch (error) {
      logWarn('scan.return_draft.save_failed', {
        request_id: req.requestId, product_record_id: productRecordId,
        error: String(error?.message || error).slice(0, 200),
      });
      return res.status(502).json({ success: false, error: 'return_draft_save_failed' });
    }
  });
};

module.exports = { installScanPageReturnDraftRoutes };
