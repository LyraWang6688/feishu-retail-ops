'use strict';

/** 「销售 → 交割单」页：只读数据 + 交付/付款异步入队 + job 状态。 */
const express = require('express');
const { createSalesDeliveryReadService } = require('../services/salesDeliveryReadService');
const { createPaymentMethodsService } = require('../services/paymentMethodsService');
const { createSalesDeliveryPaymentService } = require('../services/salesDeliveryPaymentService');
const { createSalesDeliveryAsyncService } = require('../services/salesDeliveryAsyncService');
const { RetainedDeductionService } = require('../services/retainedDeductionService');
const { getSharedSalesOrderNoCache } = require('../services/salesOrderNoCache');
const { createRetainedDeductionAsyncService } = require('../services/retainedDeductionAsyncService');
const { redirectWithSubmitToast } = require('../utils/submitToast');
const { tapIdFromRequest } = require('../utils/correlationFields');
const { getAsyncJobService } = require('../services/asyncJobRuntime');
const { SUBMIT_TOAST } = require('../config/submitToast');
const { ASYNC_JOBS } = require('../config/asyncJobs');
const { logError, logWarn } = require('../utils/logger');
const { DELIVERY_PAYMENT } = require('../config/salesDeliveryPage');
const { isRetriableOrderReadError } = require('../config/orderReadRetry');

const createWorkbenchSalesDeliveryRoutes = ({ options = {}, followup, ordersCache } = {}) => {
  const router = express.Router();
  const gateway = options.gateway || followup.gateway;
  const paymentMethods = options.paymentMethodsService || createPaymentMethodsService(gateway);
  const read = createSalesDeliveryReadService({ gateway, paymentMethods });
  let pay = null;
  let async = null;
  let retainedDeductionAsync = null;

  const getPay = () => {
    if (!pay) {
      pay = createSalesDeliveryPaymentService({ gateway, payments: followup.payments, store: followup.store });
    }
    return pay;
  };
  const getAsync = () => {
    if (!async) {
      const jobs = options.asyncJobs || getAsyncJobService();
      if (!jobs) throw new Error('async jobs disabled');
      async = createSalesDeliveryAsyncService({
        jobs,
        legacyDir: options.salesDeliveryLegacyJobsDir,
        deliver: async (payload, correlation) => {
          // ⚠️ 2026-12-09：弹窗里的配品/赠品 + 幂等键必须**原样透传**。
          //    少传一个字段不会报错，只会静默丢行（2026-12-09 线上就是这样丢了 2 条赠品）。
          const result = await followup.delivery.deliver({
            salesEntryRecordId: payload.salesEntryRecordId,
            detailRecordIds: payload.detailRecordIds,
            accessoryRows: Array.isArray(payload.accessoryRows) ? payload.accessoryRows : [],
            giftRows: Array.isArray(payload.giftRows) ? payload.giftRows : [],
            operatorOpenId: payload.operatorOpenId,
          }, { correlation: { ...(correlation || {}), task_id: correlation?.task_id || '' } });
          return result;
        },
        pay: (payload) => getPay().pay(payload),
        onSettled: () => ordersCache?.invalidate?.(),
      });
      async.start().catch((error) =>
        logWarn('workbench.sales.delivery.failed', { reason: 'job_start_failed', error: error.message }));
    }
    return async;
  };

  const getRetainedDeductionAsync = () => {
    if (!retainedDeductionAsync) {
      retainedDeductionAsync = createRetainedDeductionAsyncService({
        deductionService: new RetainedDeductionService({
          gateway,
          // 与扫码销售共用一个本地取号器：取号即预占，避免两边各拿 0004。
          orderNoAllocator: () => getSharedSalesOrderNoCache({ gateway }).next(),
        }),
        asyncJobs: options.asyncJobs || getAsyncJobService(),
      });
    }
    return retainedDeductionAsync;
  };

  // 已留存抵扣：扫码页表单 POST → 本地形状校验 → 入队 → 303 统一 toast。
  router.post('/sales/delivery/retained-deductions', async (req, res) => {
    const body = req.body || {};
    const payload = {
      requestId: String(body.requestId || '').trim(),
      retainedPaymentRecordId: String(body.retainedPaymentRecordId || '').trim(),
      retainedSalesEntryRecordId: String(body.retainedSalesEntryRecordId || '').trim(),
      newProductRecordId: String(body.newProductRecordId || '').trim(),
      newSize: String(body.newSize || '').trim(),
      newAmount: String(body.newAmount || '').trim(),
      diffPaymentMethod: String(body.diffPaymentMethod || '').trim(),
      remainderMode: String(body.remainderMode || '').trim(),
      operatorOpenId: req.workbenchUser?.open_id || '',
      correlation: tapIdFromRequest(req),
    };
    try {
      await getRetainedDeductionAsync().submit(payload);
      return redirectWithSubmitToast(res, {});
    } catch (error) {
      logWarn('workbench.sales.retained_deduction.submit_failed', {
        request_id: req.requestId, error: error.message,
      });
      return res.redirect(303, req.get('referer') || '/workbench/');
    }
  });

  router.get('/sales/delivery', async (req, res) => {
    try {
      return res.json({
        success: true,
        ...await read.listDeliveryData(),
        submit_toast: { text: SUBMIT_TOAST.text },
        job_poll: { interval_ms: ASYNC_JOBS.poll.intervalMs, timeout_ms: ASYNC_JOBS.poll.maxMs },
      });
    }
    catch (error) {
      logError('workbench.sales.orders.failed', { request_id: req.requestId, chain: 'delivery', error: error.message });
      // 2026-12-08：瞬时读错误（1254607 这类）给人话，别的照旧如实给原文。
      // ⚠️ 请求编号由页面统一补（`core/ui.js:describeError`）——这里再拼一次就重复了。
      const message = isRetriableOrderReadError(error)
        ? DELIVERY_PAYMENT.errors.readTransient
        : error.message;
      return res.status(502).json({ success: false, error: message });
    }
  });

  router.post('/sales/delivery/deliveries', async (req, res) => {
    try {
      const { job } = await getAsync().enqueue({
        type: 'delivery', requestId: req.body?.requestId,
        payload: {
          salesEntryRecordId: req.body?.salesEntryRecordId,
          detailRecordIds: Array.isArray(req.body?.detailRecordIds) ? req.body.detailRecordIds : [],
          // 2026-12-09：交付弹窗里的配品 / 赠品（每次只带这一次送的，服务端**追加**）
          accessoryRows: Array.isArray(req.body?.accessoryRows) ? req.body.accessoryRows : [],
          giftRows: Array.isArray(req.body?.giftRows) ? req.body.giftRows : [],
          operatorOpenId: req.workbenchUser?.open_id || '',
          operatorName: req.workbenchUser?.name || '',
        },
      });
      return res.status(202).json({ success: true, jobId: job.job_id, status: job.status });
    } catch (error) {
      logError('workbench.sales.delivery.failed', { request_id: req.requestId, chain: 'delivery_enqueue', error: error.message });
      return res.status(400).json({ success: false, error: error.message });
    }
  });

  router.post('/sales/delivery/payments', async (req, res) => {
    try {
      const { job } = await getAsync().enqueue({
        type: 'payment', requestId: req.body?.requestId,
        payload: {
          salesEntryRecordId: req.body?.salesEntryRecordId,
          // 2026-12-08：多种收款方式（Array<{ method, amount }>，不再接受单行 amount+method）
          payments: Array.isArray(req.body?.payments) ? req.body.payments : [],
          // 2026-12-09：付款弹窗里的配品 / 赠品（追加；配品金额加到应收上）
          accessoryRows: Array.isArray(req.body?.accessoryRows) ? req.body.accessoryRows : [],
          giftRows: Array.isArray(req.body?.giftRows) ? req.body.giftRows : [],
          requestId: req.body?.requestId,
          operatorOpenId: req.workbenchUser?.open_id || '',
          operatorName: req.workbenchUser?.name || '',
        },
      });
      return res.status(202).json({ success: true, jobId: job.job_id, status: job.status });
    } catch (error) {
      logError('workbench.sales.payment.failed', { request_id: req.requestId, chain: 'delivery_enqueue', error: error.message });
      return res.status(400).json({ success: false, error: error.message });
    }
  });

  return router;
};

module.exports = { createWorkbenchSalesDeliveryRoutes };
