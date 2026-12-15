'use strict';

/**
 * 验收单 → 从飞书聊天选图（2026-12-15）。
 * 独立成模块，避免 routes/workbench/purchase.js 超过 800 行文件大小棘轮。
 */
const { createAcceptanceChatImageService } = require('../../services/acceptanceChatImageService');
const ACCEPTANCE_CHAT = require('../../config/acceptanceChatImages');
const arrivalTab = require('../../config/workbenchArrival');
const { logError, logWarn } = require('../../utils/logger');

const registerAcceptanceChatImageRoutes = (router, { options = {} } = {}) => {
  // 2026-12-15：验收单 → 从飞书聊天选图（用来财的 user_access_token 读所选会话）。
  let acceptanceChatImages = options.acceptanceChatImages || null;
  const resolveAcceptanceChatImages = () => {
    if (!acceptanceChatImages) acceptanceChatImages = createAcceptanceChatImageService();
    return acceptanceChatImages;
  };
  const chatImageFailure = (res, result) => {
    if (result?.reason === 'auth_required') {
      return res.status(401).json({
        success: false, error: result.message, reason: 'auth_required', auth_required: true,
      });
    }
    const status = result?.reason === 'invalid_chat' || result?.reason === 'invalid_image' ? 400
      : result?.reason === 'too_large' ? 413 : 502;
    return res.status(status).json({ success: false, error: result?.message || 'chat image failed', reason: result?.reason || 'failed' });
  };

  router.get(arrivalTab.api.chatImages, async (req, res) => {
    try {
      const result = await resolveAcceptanceChatImages().listRecentImages({
        openId: req.workbenchUser?.open_id || '',
        chatId: req.query?.chatId,
      });
      if (result?.ok) return res.json({ success: true, images: result.images || [] });
      if (result?.reason !== 'invalid_chat') {
        logWarn('workbench.purchase.acceptance_chat_images.failed', {
          request_id: req.requestId, reason: result?.reason || 'failed', code: result?.code,
        });
      }
      return chatImageFailure(res, result);
    } catch (error) {
      logError('workbench.purchase.acceptance_chat_images.failed', {
        request_id: req.requestId, error: error.message,
      });
      return res.status(502).json({ success: false, error: ACCEPTANCE_CHAT.texts.imagesFailed, reason: 'failed' });
    }
  });

  router.get(arrivalTab.api.chatImage, async (req, res) => {
    try {
      const result = await resolveAcceptanceChatImages().getImage({
        openId: req.workbenchUser?.open_id || '',
        messageId: req.query?.messageId,
        fileKey: req.query?.fileKey,
      });
      if (result?.ok) {
        res.setHeader('Content-Type', result.contentType);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.end(result.buffer);
      }
      if (result?.reason !== 'invalid_image' && result?.reason !== 'too_large') {
        logWarn('workbench.purchase.acceptance_chat_image.failed', {
          request_id: req.requestId, reason: result?.reason || 'failed', code: result?.code,
        });
      }
      return chatImageFailure(res, result);
    } catch (error) {
      logError('workbench.purchase.acceptance_chat_image.failed', {
        request_id: req.requestId, error: error.message,
      });
      return res.status(502).json({ success: false, error: ACCEPTANCE_CHAT.texts.imageFailed, reason: 'failed' });
    }
  });
};

module.exports = { registerAcceptanceChatImageRoutes };
