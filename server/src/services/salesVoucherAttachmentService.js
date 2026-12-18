'use strict';

/**
 * 销售主表「销售凭证」附件（2026-12-18）。
 *
 * 与纸质/电子同一份 renderSalesVoucher 80mm 模板；电子/附件用 digital 彩色 theme。
 * 文件名沿用「销售凭证_<单号>.png」；每次把该字段覆盖为这一张（不追加旧版/旧轮次）。
 * 写入失败只告警，不回滚已经成功的销售。
 */
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createSalesVoucherService } = require('./salesVoucherService');
const { renderSalesVoucherPdf } = require('./salesVoucherArtifactService');
const { logInfo, logWarn } = require('../utils/logger');
const { SALES_VOUCHER_ATTACHMENT } = require('../config/salesVoucherPrint');

const voucherAttachmentFileName = (orderNo = '') => SALES_VOUCHER_ATTACHMENT.fileNamePrefix + String(orderNo || '').trim() + '.png';

const createSalesVoucherAttachmentService = ({ gateway, render = renderSalesVoucherPdf, loadVoucher = null } = {}) => {
  if (!gateway) throw new Error('SalesVoucherAttachmentService requires gateway');
  const reader = createSalesVoucherService({ gateway });
  const load = loadVoucher || ((query) => reader.loadVoucher(query));

  const writeVoucherAttachment = async ({ recordId = '', orderNo = '', correlation = {} } = {}) => {
    const voucher = await load(recordId ? { recordId } : { orderNo });
    const rid = String(voucher?.recordId || recordId || '').trim();
    const order = String(voucher?.orderNo || orderNo || '').trim();
    if (!rid) throw new Error('销售凭证附件缺少销售主表 record_id');
    if (!order) throw new Error('销售凭证附件缺少销售单号');
    const rendered = await render({ voucher, theme: 'digital' });
    const png = rendered?.pngFirst;
    if (!Buffer.isBuffer(png) || !png.length) throw new Error('销售凭证附件 PNG 生成失败');
    const fileName = voucherAttachmentFileName(order);
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sales-voucher-attachment-'));
    try {
      const filePath = path.join(tempDir, fileName);
      await fs.writeFile(filePath, png);
      const fileToken = await gateway.uploadAttachment(filePath, { operation: SALES_VOUCHER_ATTACHMENT.uploadOperation });
      if (!fileToken) throw new Error('销售凭证附件上传未返回 file_token');
      await gateway.update('salesEntry', rid, { salesVoucher: [{ file_token: fileToken }] }, { correlation });
      logInfo('sales.voucher.attachment.written', {
        sales_entry_record_id: rid, order_no: order, file_name: fileName, file_token: fileToken, png_bytes: png.length,
        width_mm: rendered?.meta?.width_mm, height_mm: rendered?.meta?.height_mm, ...correlation,
      });
      return { ok: true, recordId: rid, orderNo: order, fileName, fileToken, bytes: png.length };
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  const ensureAfterSaleSuccess = async (input = {}) => {
    if (typeof gateway.uploadAttachment !== 'function') return { ok: false, skipped: true, reason: 'no_upload_attachment' };
    try { return await writeVoucherAttachment(input); } catch (error) {
      logWarn('sales.voucher.attachment.failed', {
        sales_entry_record_id: String(input.recordId || ''), order_no: String(input.orderNo || ''),
        error: String(error?.message || error).slice(0, 300),
      });
      return { ok: false, error: String(error?.message || error) };
    }
  };

  return { writeVoucherAttachment, ensureAfterSaleSuccess };
};

module.exports = { createSalesVoucherAttachmentService, voucherAttachmentFileName };
