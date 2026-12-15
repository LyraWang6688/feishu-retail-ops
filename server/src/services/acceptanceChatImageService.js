'use strict';

/**
 * 「验收单 → 从飞书聊天选图」的服务端读取器。
 *
 * 用户先用 tt.chooseChat 选会话（单聊/群聊）得到 chatId；这里用当前登录人的
 * user_access_token（来财应用）读该会话最近消息，最多返回最近 5 条图片消息。
 * 只读、不落库；下载资源时用同一个用户 token。
 */
const CHAT = require('../config/acceptanceChatImages');
const { getUserAccessToken } = require('./feishuUserAccessTokenService');

const AUTH_ERROR_CODES = new Set([99991663, 99991668, 99991679, 99991672]);
const isAuthError = (code, message = '') => AUTH_ERROR_CODES.has(Number(code))
  || /scope|permission|unauthor|access.?token/i.test(String(message || ''));

const parseImageMessage = (item) => {
  if (!item || item.deleted === true || item.msg_type !== 'image') return null;
  let content = {};
  try { content = typeof item.body?.content === 'string' ? JSON.parse(item.body.content) : (item.body?.content || {}); } catch (_) { return null; }
  const imageKey = String(content.image_key || content.imageKey || '').trim();
  if (!imageKey) return null;
  return {
    messageId: String(item.message_id || '').trim(),
    fileKey: imageKey,
    createTime: Number(item.create_time) || 0,
  };
};

const createAcceptanceChatImageService = ({
  fetchImpl = (...args) => fetch(...args),
  getToken = getUserAccessToken,
  config = CHAT,
  now = () => Date.now(),
} = {}) => {
  const headersOf = (token) => ({ Authorization: `Bearer ${token}` });

  const listRecentImages = async ({ openId, chatId } = {}) => {
    const id = String(chatId || '').trim();
    if (!/^oc_[A-Za-z0-9_-]{1,200}$/.test(id)) return { ok: false, reason: 'invalid_chat', message: config.texts.chatIdInvalid };
    let token = '';
    try { token = String(await getToken(openId) || '').trim(); } catch (_) { token = ''; }
    if (!token) return { ok: false, reason: 'auth_required', message: config.texts.authRequired };

    const images = [];
    let pageToken = '';
    for (let page = 0; page < config.maxPages && images.length < config.imageLimit; page += 1) {
      const query = new URLSearchParams({
        container_id_type: 'chat', container_id: id,
        sort_type: 'ByCreateTimeDesc', page_size: String(config.pageSize),
      });
      if (pageToken) query.set('page_token', pageToken);
      let response;
      try { response = await fetchImpl(`${config.messagesUrl}?${query.toString()}`, { headers: headersOf(token) }); } catch (_) {
        return { ok: false, reason: 'failed', message: config.texts.imagesFailed };
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.code) {
        if (isAuthError(payload.code, payload.msg)) {
          return { ok: false, reason: 'auth_required', code: payload.code, message: config.texts.permissionDenied };
        }
        return { ok: false, reason: 'failed', code: payload.code, message: config.texts.imagesFailed };
      }
      const data = payload.data || {};
      for (const item of Array.isArray(data.items) ? data.items : []) {
        const image = parseImageMessage(item);
        if (!image) continue;
        images.push(image);
        if (images.length >= config.imageLimit) break;
      }
      pageToken = String(data.page_token || '').trim();
      if (!data.has_more || !pageToken) break;
    }
    return { ok: true, images, hasMore: false };
  };

  const getImage = async ({ openId, messageId, fileKey } = {}) => {
    const mid = String(messageId || '').trim();
    const key = String(fileKey || '').trim();
    if (!mid || !key || mid.length > 512 || key.length > 512) {
      return { ok: false, reason: 'invalid_image', message: config.texts.messageInvalid };
    }
    let token = '';
    try { token = String(await getToken(openId) || '').trim(); } catch (_) { token = ''; }
    if (!token) return { ok: false, reason: 'auth_required', message: config.texts.authRequired };
    const url = `${config.messagesUrl}/${encodeURIComponent(mid)}/resources/${encodeURIComponent(key)}?type=image`;
    let response;
    try { response = await fetchImpl(url, { headers: headersOf(token) }); } catch (_) {
      return { ok: false, reason: 'failed', message: config.texts.imageFailed };
    }
    const contentType = String(response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!response.ok || !contentType.startsWith('image/')) {
      let payload = {};
      try { payload = await response.json(); } catch (_) { payload = {}; }
      if (isAuthError(payload.code, payload.msg)) {
        return { ok: false, reason: 'auth_required', code: payload.code, message: config.texts.permissionDenied };
      }
      return { ok: false, reason: 'failed', code: payload.code, message: config.texts.imageFailed };
    }
    let buffer;
    try { buffer = Buffer.from(await response.arrayBuffer()); } catch (_) {
      return { ok: false, reason: 'failed', message: config.texts.imageFailed };
    }
    if (!buffer.length) return { ok: false, reason: 'failed', message: config.texts.imageFailed };
    if (buffer.length > 10 * 1024 * 1024) return { ok: false, reason: 'too_large', message: config.texts.imageTooLarge };
    return { ok: true, buffer, contentType };
  };

  return { listRecentImages, getImage, now };
};

module.exports = { createAcceptanceChatImageService, parseImageMessage };
