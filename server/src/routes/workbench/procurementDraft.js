'use strict';

const express = require('express');
const { getProcurementDraftService } = require('../../services/procurementDraftRuntime');
const { logInfo, logWarn } = require('../../utils/logger');

const createWorkbenchProcurementDraftRoutes = ({ options = {} } = {}) => {
  const router = express.Router();
  const service = () => options.procurementDraft || getProcurementDraftService();
  const openIdOf = (req) => String(req.workbenchUser?.open_id || '').trim();

  router.get('/procurement/draft', async (req, res) => {
    try {
      const draft = await service().get({ openId: openIdOf(req) });
      logInfo('workbench.procurement_draft.loaded', {
        request_id: req.requestId,
        has_draft: Boolean(draft),
        snapshot_version: draft?.snapshot?.version ?? null,
        products: draft?.snapshot?.products ? Object.keys(draft.snapshot.products).length : 0,
      });
      return res.json({ success: true, draft: draft ? { savedAt: draft.saved_at, snapshot: draft.snapshot } : null });
    } catch (error) {
      logWarn('workbench.procurement_draft.get_failed', { request_id: req.requestId, error: String(error?.message || error).slice(0, 200) });
      return res.status(502).json({ success: false, error: 'draft_get_failed' });
    }
  });

  router.post('/procurement/draft', async (req, res) => {
    const startedAt = Date.now();
    const snapshot = req.body?.snapshot && typeof req.body.snapshot === 'object' ? req.body.snapshot : {};
    const source = String(req.body?.source || '').trim() === 'auto' ? 'auto' : 'manual';
    try {
      const result = await service().save({ openId: openIdOf(req), snapshot });
      if (!result.ok) {
        if (result.code === 'draft_version_mismatch') {
          logWarn('workbench.procurement_draft.version_rejected', {
            request_id: req.requestId, snapshot_version: snapshot.version ?? null,
          });
        }
        return res.status(400).json({ success: false, error: result.code || 'draft_save_failed' });
      }
      logInfo('workbench.procurement_draft.saved', {
        request_id: req.requestId,
        source,
        snapshot_version: snapshot.version ?? null,
        products: snapshot.products ? Object.keys(snapshot.products).length : 0,
        bytes: Buffer.byteLength(JSON.stringify(snapshot), 'utf8'),
        duration_ms: Date.now() - startedAt,
      });
      return res.json({ success: true, draft: { savedAt: result.draft.saved_at, version: snapshot.version ?? null } });
    } catch (error) {
      logWarn('workbench.procurement_draft.save_failed', { request_id: req.requestId, error: String(error?.message || error).slice(0, 200) });
      return res.status(502).json({ success: false, error: 'draft_save_failed' });
    }
  });

  router.delete('/procurement/draft', async (req, res) => {
    try {
      await service().remove({ openId: openIdOf(req) });
      return res.json({ success: true });
    } catch (error) {
      logWarn('workbench.procurement_draft.remove_failed', { request_id: req.requestId, error: String(error?.message || error).slice(0, 200) });
      return res.status(502).json({ success: false, error: 'draft_remove_failed' });
    }
  });

  return router;
};

module.exports = { createWorkbenchProcurementDraftRoutes };
