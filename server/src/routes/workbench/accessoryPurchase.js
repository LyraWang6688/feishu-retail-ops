'use strict';
const express = require('express');
const { createAccessoryPurchaseService } = require('../../services/accessoryPurchaseService');
const { PURCHASE_KIND_TEXTS } = require('../../config/purchaseKinds');

const createAccessoryPurchaseRouter = ({ options = {} } = {}) => {
  const router = express.Router();
  let service = options.accessoryPurchaseService || null;
  const resolve = () => service || (service = createAccessoryPurchaseService({ gateway: options.gateway }));
  const openIdOf = (req) => String(req.workbenchUser?.open_id || '').trim();
  const fail = (res, error) => res.status(error?.statusCode === 400 ? 400 : 502).json({ success: false, error: error?.message || PURCHASE_KIND_TEXTS.genericFailed });

  router.get('/options', async (req, res) => {
    if (!openIdOf(req)) return res.status(401).json({ success: false, error: PURCHASE_KIND_TEXTS.unauthorized });
    try { return res.json({ success: true, suppliers: await resolve().listSuppliers(), accessories: await resolve().listAccessories() }); } catch (e) { return fail(res, e); }
  });
  router.get('/pending', async (req, res) => {
    if (!openIdOf(req)) return res.status(401).json({ success: false, error: PURCHASE_KIND_TEXTS.unauthorized });
    try { return res.json({ success: true, orders: await resolve().listPending() }); } catch (e) { return fail(res, e); }
  });
  router.post('/reports', async (req, res) => {
    const openId = openIdOf(req);
    if (!openId) return res.status(401).json({ success: false, error: PURCHASE_KIND_TEXTS.unauthorized });
    try {
      const result = await resolve().createReport({ openId, ...req.body, requestId: req.requestId });
      return res.json({ success: true, ...result });
    } catch (e) { return fail(res, e); }
  });
  router.post('/accept', async (req, res) => {
    const openId = openIdOf(req);
    if (!openId) return res.status(401).json({ success: false, error: PURCHASE_KIND_TEXTS.unauthorized });
    try { return res.json({ success: true, ...(await resolve().acceptLine({ openId, ...req.body })) }); } catch (e) { return fail(res, e); }
  });
  return router;
};

module.exports = { createAccessoryPurchaseRouter };
