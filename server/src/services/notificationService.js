'use strict';

/**
 * 统一通知服务（唯一入口；2026-12-22 起只写工作台站内通知 inbox）。
 *
 * 2026-12-14 删除群消息、2026-12-22 删除最后两条 private 事件与 notificationService 的飞书发送分支。
 * 事件 → resolveNotification → inbox → workbenchNotificationService.add
 * 不读任何 CHAT_ID / OPEN_ID；不调用任何飞书 IM / CardKit 发送接口。
 */
const { resolveNotification, NOTIFICATION_EVENTS } = require('../config/notifications');
const { logInfo, logWarn } = require('../utils/logger');

const createNotificationService = ({ logger = { logInfo, logWarn } } = {}) => {
  const warn = typeof logger.logWarn === 'function' ? logger.logWarn : () => {};
  const inboxAdd = (level, text, ctx = {}) => {
    try {
      // eslint-disable-next-line global-require
      const { getSharedWorkbenchNotificationService } = require('./workbenchNotificationService');
      getSharedWorkbenchNotificationService().add({
        level,
        title: String(ctx.data?.title || NOTIFICATION_EVENTS[ctx.event]?.title || ctx.event),
        text: String(text || ''),
        toOpenId: String(ctx.options?.actorOpenId || ctx.data?.actorOpenId || '').trim(),
        toName: String(ctx.options?.actorName || ctx.data?.actorName || '').trim(),
      });
    } catch (_) { /* 站内通知写失败不影响业务 */ }
  };

  const send = async (event, data = {}, options = {}) => {
    const resolved = resolveNotification(event);
    if (!resolved.enabled || resolved.reason !== 'ok') {
      warn('notification.skipped', { event, reason: resolved.reason || 'disabled', target: resolved.target || '' });
      return { ok: false, event, reason: resolved.reason || 'disabled' };
    }
    // async_job_failed 由 asyncJobNotifier 自己写 inbox（避免重复）。
    if (event !== 'async_job_failed') {
      const definition = NOTIFICATION_EVENTS[event] || {};
      const text = data.text != null ? String(data.text)
        : (Array.isArray(data.lines) ? data.lines.join('\n') : (data.summary || ''));
      inboxAdd(options.level || definition.inboxLevel || 'info', text, { event, data, options });
    }
    return { ok: true, event, target: 'inbox', format: 'text' };
  };

  return { send, notify: send };
};

const createDefaultNotificationService = () => createNotificationService();

module.exports = { createNotificationService, createDefaultNotificationService };
