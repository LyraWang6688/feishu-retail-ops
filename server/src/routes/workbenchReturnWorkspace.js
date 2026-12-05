'use strict';

/** 退货工作台 API：读长期草稿 / 加载货品 / 加货 / 删货 / 统一提交。 */
const express = require('express');
const { createWorkbenchReturnWorkspaceService } = require('../services/workbenchReturnWorkspaceService');
const { RETURN_WORKSPACE } = require('../config/returnWorkspace');

const createWorkbenchReturnWorkspaceRouter = ({ options = {} } = {}) => {
  const router = express.Router();
  let service = options.returnWorkspaceService || null;
  const resolve = () => {
    if (!service) service = createWorkbenchReturnWorkspaceService({ gateway: options.gateway });
    return service;
  };
  const openIdOf = (req) => String(req.workbenchUser?.open_id || '').trim();
  const fail = (res, error) => {
    const status = error?.statusCode === 404 ? 404 : (error?.statusCode === 400 ? 400 : 502);
    return res.status(status).json({ success: false, error: error?.message || RETURN_WORKSPACE.texts.genericFailed });
  };

  router.get('/draft', async (req, res) => {
    const openId = openIdOf(req);
    if (!openId) return res.status(401).json({ success: false, error: RETURN_WORKSPACE.texts.unauthorized });
    try { return res.json({ success: true, ...(await resolve().getDraft(openId)) }); } catch (error) { return fail(res, error); }
  });
  router.get('/product/:productRecordId', async (req, res) => {
    if (!openIdOf(req)) return res.status(401).json({ success: false, error: RETURN_WORKSPACE.texts.unauthorized });
    try {
      return res.json({ success: true, product: await resolve().loadProduct(req.params.productRecordId, req.requestId) });
    } catch (error) { return fail(res, error); }
  });
  router.post('/items', async (req, res) => {
    const openId = openIdOf(req);
    if (!openId) return res.status(401).json({ success: false, error: RETURN_WORKSPACE.texts.unauthorized });
    try { return res.json({ success: true, ...(await resolve().addItem(openId, req.body || {})) }); } catch (error) { return fail(res, error); }
  });
  router.delete('/items/:productRecordId', async (req, res) => {
    const openId = openIdOf(req);
    if (!openId) return res.status(401).json({ success: false, error: RETURN_WORKSPACE.texts.unauthorized });
    try { return res.json({ success: true, ...(await resolve().removeItem(openId, req.params.productRecordId)) }); } catch (error) { return fail(res, error); }
  });
  router.post('/clear', async (req, res) => {
    const openId = openIdOf(req);
    if (!openId) return res.status(401).json({ success: false, error: RETURN_WORKSPACE.texts.unauthorized });
    try { return res.json({ success: true, ...(await resolve().clear(openId)) }); } catch (error) { return fail(res, error); }
  });
  router.post('/submit', async (req, res) => {
    const openId = openIdOf(req);
    if (!openId) return res.status(401).json({ success: false, error: RETURN_WORKSPACE.texts.unauthorized });
    try {
      const result = await resolve().submit(openId, {
        requestId: req.requestId, submitKey: String(req.body?.submitKey || '').trim(),
      });
      return res.json({ success: true, ...result });
    } catch (error) {
      return res.status(error?.statusCode || 502).json({
        success: false, error: error?.message || RETURN_WORKSPACE.texts.submitFailed,
        batches: error?.batches || [], failures: error?.failures || [],
      });
    }
  });

  return router;
};

module.exports = { createWorkbenchReturnWorkspaceRouter };
