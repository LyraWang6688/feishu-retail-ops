'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { ACCESSORY_PURCHASE_DOCUMENT } = require('../config/accessoryPurchaseDocument');
const { logInfo, logWarn } = require('../utils/logger');
const { renderFlatDocumentPng } = require('./purchaseRequestImageService');

const render = async ({ title, supplierName = "", batchNo = "", rows = [], amount = null, config: documentConfig = ACCESSORY_PURCHASE_DOCUMENT } = {}) => {
  const keys = ["accessoryName", "specification", "quantity"];
  const widths = Array.isArray(documentConfig.columnWidths) ? documentConfig.columnWidths : [360, 300, 160];
  const columns = (documentConfig.columns || []).map((label, index) => ({
    key: keys[index] || "", label, width: Number(widths[index] || 0),
    maxWidth: Math.max(0, Number(widths[index] || 0) - 24),
  }));
  const subtitle = [
    `${documentConfig.supplierLabel}：${supplierName || "—"}`,
    `${documentConfig.batchLabel}：${batchNo || "—"}`,
    `${documentConfig.totalLabel}：${rows.length}`,
  ].join(" · ");
  return renderFlatDocumentPng({
    title, subtitle, columns, rows,
    amountText: amount === null ? "" : `${documentConfig.amountLabel}：${amount}`,
    emptyText: documentConfig.emptyText,
  });
};

const createAccessoryPurchaseDocumentService = ({ gateway, config = ACCESSORY_PURCHASE_DOCUMENT } = {}) => {
  const table = () => V1_BITABLE_SCHEMA.tables.purchaseOrderBatch;
  const documentField = () => table().fields.document;
  const attachmentTokens = (cell) => (Array.isArray(cell) ? cell : []).map((item) => item?.file_token || item?.fileToken).filter(Boolean);
  const attachmentNames = (cell) => (Array.isArray(cell) ? cell : []).map((item) => String(item?.name || '')).filter(Boolean);

  const attach = async ({ batchRecordId, png, fileName }) => {
    const record = await gateway.get('purchaseOrderBatch', batchRecordId);
    const field = documentField();
    const cell = record?.fields?.[field];
    if (attachmentNames(cell).includes(fileName)) return { written: false, skipped: true };
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'accessory-doc-'));
    const filePath = path.join(dir, fileName);
    try {
      await fs.writeFile(filePath, png);
      const token = await gateway.uploadAttachment(filePath);
      const tokens = [...new Set([...attachmentTokens(cell), token])];
      await gateway.update('purchaseOrderBatch', batchRecordId, { document: tokens.map((fileToken) => ({ file_token: fileToken })) });
      return { written: true, token };
    } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => null); }
  };

  const deliver = async ({ batchNo, batchRecordId, supplierName, rows, amount = null, acceptance = false, openId = '' } = {}) => {
    const title = acceptance ? config.acceptanceTitle : config.title;
    const fileName = `${String(batchNo || '').replace(/[\\/:*?"<>|]/g, '_')}-${acceptance ? config.acceptanceFileSuffix : config.fileSuffix}.png`;
    let png;
    try { png = await render({ title, supplierName, batchNo, rows, amount }); } catch (error) {
      logWarn('accessory.purchase.document.render_failed', { batch_no: batchNo, error: error?.message });
      return { ok: false, reason: 'render_failed' };
    }
    let attached = { written: false };
    try { attached = await attach({ batchRecordId, png, fileName }); } catch (error) {
      logWarn('accessory.purchase.document.attach_failed', { batch_no: batchNo, error: error?.message });
    }
    return { ok: true, attached };
  };

  return { render, deliver };
};

module.exports = { createAccessoryPurchaseDocumentService, render };
