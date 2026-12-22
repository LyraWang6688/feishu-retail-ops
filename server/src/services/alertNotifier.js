'use strict';

/**
 * 观测告警发送器：统一走 notificationService 写工作台站内通知（不再发飞书消息）。
 * 总开关仍由 OBSERVABILITY_ALERTS_ENABLED 控制。
 * 不在这里另写 inbox（否则 notificationService 会再写一条 → 480/481 成对重复）。
 */
const { OBSERVABILITY_ALERTS } = require('../config/alerts');
const { logWarn, logInfo } = require('../utils/logger');
const { createDefaultNotificationService } = require('./notificationService');

const createAlertNotifier = ({
  config = OBSERVABILITY_ALERTS,
  notificationService,
  logger = { logWarn, logInfo },
} = {}) => {
  const service = notificationService || createDefaultNotificationService();
  const warn = typeof logger.logWarn === 'function' ? logger.logWarn : () => {};
  const info = typeof logger.logInfo === 'function' ? logger.logInfo : () => {};
  return async (alert) => {
    const result = await service.send('observability_alert', {
      lines: [String(alert?.text || '')],
    });
    if (!result.ok) {
      warn('observability.alert.skipped', {
        rule: alert?.rule, reason: result.reason || 'send_failed',
      });
      return false;
    }
    info('observability.alert.sent', { rule: alert?.rule, target: result.target });
    return true;
  };
};

module.exports = { createAlertNotifier };
