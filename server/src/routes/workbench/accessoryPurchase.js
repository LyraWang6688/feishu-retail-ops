'use strict';
const express = require('express');
const { createAccessoryPurchaseService } = require('../../services/accessoryPurchaseService');
const { createPurchaseWriteBackgroundService } = require('../../services/purchaseWriteBackgroundService');
const { createAsyncJobPurchaseRunner } = require('../../services/asyncJobPurchaseRunner');
const { getAsyncJobService } = require('../../services/asyncJobRuntime');
const { ASYNC_JOBS, ASYNC_JOB_TYPES } = require('../../config/asyncJobs');
const { SUBMIT_TOAST } = require('../../config/submitToast');
const { submitToastUrl } = require('../../utils/submitToast');
const { PURCHASE_KIND_TEXTS } = require('../../config/purchaseKinds');
const { parseExpressFee } = require('../../services/purchaseExpressFeeService');

const createAccessoryPurchaseRouter = ({ options = {} } = {}) => {
  const router = express.Router();
  let service = options.accessoryPurchaseService || null;
  const resolve = () => service || (service = createAccessoryPurchaseService({ gateway: options.gateway }));
  const asyncJobs = options.asyncJobs !== undefined ? options.asyncJobs : getAsyncJobService();
  let background = options.accessoryPurchaseBackground || null;
  const resolveBackground = () => {
    if (background) return background;
    background = createPurchaseWriteBackgroundService({
      jobRunner: options.accessoryPurchaseJobRunner !== undefined
        ? options.accessoryPurchaseJobRunner
        : createAsyncJobPurchaseRunner({ asyncJob: asyncJobs }),
      config: { texts: { backgroundFailedNotified: ASYNC_JOBS.texts.hints.backgroundFailedNotified } },
    });
    return background;
  };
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
    const body = req.body || {};
    if (!String(body.supplierId || '').trim() || !Array.isArray(body.lines) || !body.lines.length) {
      return res.status(400).json({ success: false, error: PURCHASE_KIND_TEXTS.linesRequired });
    }
    try {
      const submitKey = String(body.submitKey || req.requestId || '').trim();
      const jobId = asyncJobs && typeof asyncJobs.jobIdFor === 'function'
        ? asyncJobs.jobIdFor(ASYNC_JOB_TYPES.PURCHASE_ACCESSORY, submitKey) : '';
      void resolveBackground().scheduleCustomRest({
        chain: 'accessory_purchase',
        requestId: req.requestId,
        submitKey,
        jobMeta: {
          ownerOpenId: openId,
          step: ASYNC_JOBS.texts.stepLabels.purchaseAccessory,
          requestId: req.requestId,
          submitKey,
        },
        run: async () => resolve().createReport({ openId, ...body, requestId: req.requestId, submitKey }),
      });
      return res.status(202).json({
        success: true, accepted: true, job_id: jobId,
        toast: SUBMIT_TOAST.text, redirect_url: submitToastUrl({}),
      });
    } catch (e) { return fail(res, e); }
  });
  router.post('/accept', async (req, res) => {
    const openId = openIdOf(req);
    if (!openId) return res.status(401).json({ success: false, error: PURCHASE_KIND_TEXTS.unauthorized });
    const body = req.body || {};
    const detailIds = Array.isArray(body.detailIds) ? body.detailIds : (body.detailId ? [body.detailId] : []);
    if (!String(body.batchNo || '').trim() || !detailIds.length) {
      return res.status(400).json({ success: false, error: PURCHASE_KIND_TEXTS.detailNotFound });
    }
    const expressFee = parseExpressFee(body.expressFee);
    if (!expressFee.ok) return res.status(400).json({ success: false, error: PURCHASE_KIND_TEXTS.expressFeeInvalid });
    try {
      const submitKey = String(body.submitKey || req.requestId || '').trim();
      const jobId = asyncJobs && typeof asyncJobs.jobIdFor === 'function'
        ? asyncJobs.jobIdFor(ASYNC_JOB_TYPES.PURCHASE_ACCEPTANCE, submitKey) : '';
      void resolveBackground().scheduleCustomRest({
        chain: 'accept',
        requestId: req.requestId,
        submitKey,
        jobMeta: {
          ownerOpenId: openId,
          step: ASYNC_JOBS.texts.stepLabels.purchaseAcceptance,
          requestId: req.requestId,
          submitKey,
        },
        run: async () => resolve().acceptLines({
          openId, batchNo: body.batchNo, detailIds,
          amount: body.amount, counterpartyDocuments: body.documents || body.counterpartyDocuments || [],
          expressFee: expressFee.value,
        }),
      });
      return res.status(202).json({
        success: true, accepted: true, job_id: jobId,
        toast: SUBMIT_TOAST.text, redirect_url: submitToastUrl({}),
      });
    } catch (e) { return fail(res, e); }
  });
  return router;
};

module.exports = { createAccessoryPurchaseRouter };
