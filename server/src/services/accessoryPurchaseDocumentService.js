'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const lark = require('@larksuiteoapi/node-sdk');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { getLarkAgentCredentials } = require('../config/larkAgent');
const { ACCESSORY_PURCHASE_DOCUMENT } = require('../config/accessoryPurchaseDocument');
const { resolveNotification } = require('../config/notifications');
const messaging = require('./purchase/messaging');
const { logInfo, logWarn } = require('../utils/logger');

const esc = (value) => String(value ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const clip = (value, n) => { const chars = Array.from(String(value || '')); return chars.length > n ? chars.slice(0, n - 1).join('') + '…' : chars.join(''); };

const render = async ({ title, supplierName = '', batchNo = '', rows = [], amount = null } = {}) => {
  const width = 1000; const margin = 40; const rowH = 46; const headerH = 56;
  const tableTop = 210; const tableBottom = tableTop + headerH + rows.length * rowH;
  const height = Math.max(560, tableBottom + (amount === null ? 70 : 110));
  const cols = [430, 380, 110];
  const x = [margin, margin + cols[0], margin + cols[0] + cols[1]];
  const tableWidth = cols.reduce((a, b) => a + b, 0);
  const rowSvg = rows.map((row, i) => {
    const y = tableTop + headerH + i * rowH;
    const cells = [row.accessoryName, row.specification || '—', row.quantity];
    return cells.map((cell, c) => `<text x="${x[c] + 12}" y="${y + 29}" font-size="20" fill="#1f2937">${esc(clip(cell, c === 1 ? 24 : 18))}</text>`).join('') +
      `<line x1="${margin}" y1="${y + rowH}" x2="${margin + tableWidth}" y2="${y + rowH}" stroke="#e5e7eb"/>`;
  }).join('');
  const amountSvg = amount === null ? '' : `<text x="${margin}" y="${tableBottom + 48}" font-size="20" fill="#1f2937">${esc(ACCESSORY_PURCHASE_DOCUMENT.amountLabel)}：${esc(amount)}</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Noto Sans CJK SC, Noto Sans SC, WenQuanYi Zen Hei, sans-serif">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="${margin}" y="70" font-size="32" font-weight="700" fill="#111827">${esc(title)}</text>
    <text x="${margin}" y="112" font-size="20" fill="#4b5563">${esc(ACCESSORY_PURCHASE_DOCUMENT.supplierLabel)}：${esc(supplierName || '—')}</text>
    <text x="${margin}" y="146" font-size="20" fill="#4b5563">${esc(ACCESSORY_PURCHASE_DOCUMENT.batchLabel)}：${esc(batchNo || '—')}</text>
    <text x="${margin}" y="180" font-size="20" fill="#4b5563">${esc(ACCESSORY_PURCHASE_DOCUMENT.totalLabel)}：${rows.length}</text>
    <rect x="${margin}" y="${tableTop}" width="${tableWidth}" height="${headerH}" rx="8" fill="#eef4ff"/>
    ${ACCESSORY_PURCHASE_DOCUMENT.columns.map((label, c) => `<text x="${x[c] + 12}" y="${tableTop + 36}" font-size="20" font-weight="600" fill="#185abd">${esc(label)}</text>`).join('')}
    ${rowSvg}
    <line x1="${margin}" y1="${tableTop}" x2="${margin}" y2="${tableBottom}" stroke="#d1d5db"/>
    <line x1="${margin + cols[0]}" y1="${tableTop}" x2="${margin + cols[0]}" y2="${tableBottom}" stroke="#d1d5db"/>
    <line x1="${margin + cols[0] + cols[1]}" y1="${tableTop}" x2="${margin + cols[0] + cols[1]}" y2="${tableBottom}" stroke="#d1d5db"/>
    <line x1="${margin + tableWidth}" y1="${tableTop}" x2="${margin + tableWidth}" y2="${tableBottom}" stroke="#d1d5db"/>
    ${amountSvg}
  </svg>`;
  return sharp(Buffer.from(svg, 'utf8')).png().toBuffer();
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
