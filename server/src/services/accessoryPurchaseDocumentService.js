'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const lark = require('@larksuiteoapi/node-sdk');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { getLarkAgentCredentials } = require('../config/larkAgent');
const { ACCESSORY_PURCHASE_DOCUMENT } = require('../config/accessoryPurchaseDocument');
const { resolveNotification } = require('../config/notifications');
const messaging = require('./purchase/messaging');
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

const createAccessoryPurchaseDocumentService = ({ gateway, client, config = ACCESSORY_PURCHASE_DOCUMENT } = {}) => {
  let resolvedClient = client || null;
  const larkClient = () => {
    if (resolvedClient) return resolvedClient;
    const { appId, appSecret } = getLarkAgentCredentials();
    resolvedClient = new lark.Client({ appId, appSecret, logger: { error() {}, warn() {}, info() {}, debug() {}, trace() {} } });
    return resolvedClient;
  };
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

  const sendToGroup = async (png, batchNo, text, operatorOpenId = '') => {
    const cli = larkClient();
    const target = resolveNotification('purchase_request_created');
    const chatId = String(target.receiveId || '').trim();
    if (!chatId) return { sent: false, reason: 'chat_id_unconfigured' };
    // 复用鞋类采购的 messaging：图片先发，文字 @ 报货人并回复到同一话题。
    const image = await messaging.sendImage.call({ client: cli }, chatId, png, 'chat_id');
    const mentionText = messaging.mentionOperatorText(operatorOpenId, text || '');
    const textResult = await messaging.sendText.call({ client: cli }, chatId, mentionText, 'chat_id', {
      replyToMessageId: image.messageId,
      inThread: Boolean(image.messageId),
    });
    logInfo('accessory.purchase.document.group_sent', {
      batch_no: batchNo, chat_id: chatId,
      message_id: image.messageId || '', text_message_id: textResult.messageId || '',
    });
    return { sent: true, messageId: image.messageId || '', textMessageId: textResult.messageId || '' };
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
    try {
      const text = (acceptance ? config.acceptanceNotice : config.notice)
        .replace('{supplier}', supplierName || '')
        .replace('{lines}', String(Array.isArray(rows) ? rows.length : 0))
        .replace('{batchNo}', batchNo || '');
      const sent = await sendToGroup(png, batchNo, text, openId);
      return { ok: true, attached, sent };
    } catch (error) {
      logWarn('accessory.purchase.document.send_failed', { batch_no: batchNo, error: error?.message });
      return { ok: true, attached, sent: { sent: false, reason: 'send_failed' } };
    }
  };

  return { render, deliver };
};

module.exports = { createAccessoryPurchaseDocumentService, render };
