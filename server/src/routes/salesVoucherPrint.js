'use strict';

/**
 * 工作台 · 销售凭证打印（80mm 连续卷纸）。
 *
 * 沿用现有 /api/workbench/label-print/* 的队列与小助手机制：
 *  · GET  /orders  → 按日期/单号选单；
 *  · POST /jobs    → enqueueVoucher → 服务器生成 80mm PDF → store-pc 自动领取 → 默认打印机。
 * 鉴权与标签打印一样：共享 requireWorkbenchAccess。**不改二维码标签的队列/路由**。
 */
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { requireWorkbenchAccess } = require('./workbench');
const { getLabelPrintQueue } = require('../services/labelPrintQueueRuntime');
const { createSalesVoucherService } = require('../services/salesVoucherService');
const { V1BitableGateway } = require('../services/v1BitableGateway');
const { createVoucherPrintLogService } = require('../services/voucherPrintLogService');
const { SALES_VOUCHER_PRINT } = require('../config/salesVoucherPrint');
const { renderSalesVoucherPdf } = require('../services/salesVoucherArtifactService');
const { logError, logWarn } = require('../utils/logger');
const { SECURITY } = require('../config/security');

const createSalesVoucherPrintRouter = (options = {}) => {
  const router = express.Router();
  // CodeQL js/missing-rate-limiting 只识别 express-rate-limit，不识别项目自定义包装。
  // 直接挂它：key 按项目既有的『X-Forwarded-For 第一跳优先』口径；validate 关掉是因为
  // Express 默认 trust proxy=false，Nginx 会带 X-Forwarded-For（项目之前因此 500 过）。
  router.use(rateLimit({
    windowMs: SECURITY.rateLimit.windowMs,
    limit: SECURITY.rateLimit.scanMax,
    standardHeaders: true,
    legacyHeaders: false,
    validate: false,
    skip: () => !SECURITY.rateLimit.enabled,
    keyGenerator: (req) => String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || req.socket?.remoteAddress || 'unknown',
    message: { success: false, error: SALES_VOUCHER_PRINT.texts.rateLimited },
  }));
  router.use(requireWorkbenchAccess);

  let readerInstance = options.salesVoucher || null;
  const reader = () => {
    if (!readerInstance) readerInstance = createSalesVoucherService({ gateway: options.gateway || new V1BitableGateway() });
    return readerInstance;
  };
  let voucherPrintLog = options.voucherPrintLog || null;
  const printLog = () => {
    if (!voucherPrintLog) {
      voucherPrintLog = createVoucherPrintLogService({ gateway: options.gateway || new V1BitableGateway() });
    }
    return voucherPrintLog;
  };
  const queue = () => options.queue || getLabelPrintQueue(options.queueOptions || {});

  router.get('/orders', async (req, res) => {
    try {
      const data = await reader().listOrders({ date: req.query.date, q: req.query.q });
      return res.json({ success: true, ...data });
    } catch (error) {
      logError('workbench.sales_voucher.orders.failed', { request_id: req.requestId, error: error.message });
      return res.status(error?.statusCode === 400 ? 400 : 502).json({ success: false, error: error.message });
    }
  });

  // 电子单据：同一张 80mm 凭证 → PNG 长图 + PDF；前端用系统分享（可选微信 / 企业微信）发给顾客。
  // 不在服务端猜收件人：销售表没有客户的企业微信 external_userid（2026-12-18 只读核对 380/381 为空）。
  router.post('/electronic', async (req, res) => {
    try {
      const voucher = await reader().loadVoucher({ recordId: req.body?.recordId, orderNo: req.body?.orderNo });
      const result = await renderSalesVoucherPdf({ voucher, theme: 'digital' });
      const baseName = SALES_VOUCHER_PRINT.texts.title + '_' + voucher.orderNo;
      // 2026-12-21：电子单据生成成功 → 「凭证打印」表记一行（媒介=电子，best-effort，不阻塞返回）。
      void Promise.resolve()
        .then(() => printLog().recordElectronic({
          requestId: req.requestId || '',
          salesEntryRecordId: voucher.recordId || req.body?.recordId || '',
          operatorOpenId: req.workbenchUser?.open_id || '',
        }))
        .catch((error) => logWarn('voucher_print.request_log.dispatch_failed', {
          job_id: req.requestId || '', error: error?.message || String(error),
        }));
      return res.json({
        success: true,
        order_no: voucher.orderNo,
        filename: baseName + '.png',
        pdf_filename: baseName + '.pdf',
        png_base64: result.pngFirst.toString('base64'),
        pdf_base64: result.pdf.toString('base64'),
        width_mm: result.meta.width_mm,
        height_mm: result.meta.height_mm,
      });
    } catch (error) {
      const code = error?.statusCode === 400 ? 400 : (error?.statusCode === 404 ? 404 : (error?.statusCode === 503 ? 503 : 502));
      logError('workbench.sales_voucher.electronic.failed', { request_id: req.requestId, error: error.message });
      return res.status(code).json({ success: false, error: error.message });
    }
  });

  router.post('/jobs', async (req, res) => {
    try {
      const result = await queue().enqueueVoucher({
        recordId: req.body?.recordId,
        orderNo: req.body?.orderNo,
        actor: req.workbenchUser?.open_id || '',
        submitKey: String(req.body?.submit_key || '').trim(),
        again: req.body?.again === true || String(req.body?.again || '') === '1',
      });
      const status = await queue().status();
      return res.json({
        success: true,
        ...result,
        status: {
          online: status.online,
          last_seen_at: status.last_seen_at,
          seconds_since_seen: status.seconds_since_seen,
          counts: status.counts,
        },
      });
    } catch (error) {
      const code = error?.statusCode === 400 ? 400 : (error?.statusCode === 404 ? 404 : (error?.statusCode === 503 ? 503 : 502));
      logError('workbench.sales_voucher.print.failed', { request_id: req.requestId, error: error.message });
      return res.status(code).json({ success: false, error: error.message });
    }
  });

  return router;
};

module.exports = { createSalesVoucherPrintRouter };
