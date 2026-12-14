'use strict';

/**
 * 采购链路通知（2026-12-14 起：群消息通知已全部删除，只写工作台通知）。
 *
 * 保留对外的同名方法（调用方不变）：
 *   · sendPurchaseGroupNotice —— 写工作台通知（按操作人；超管看全部）
 *   · sendImage / sendText    —— 旧群消息发送入口，已置为 no-op（不再调用飞书 IM）
 */
const {
  resolvePurchaseGroupNoticeConfig, renderPurchaseGroupNoticeMention,
} = require('../../config/purchaseGroupNoticeText');
const { correlationFields } = require('../../utils/correlationFields');

const messaging = {
  /** 群消息已删除：仍保留目标判据（出图链路需要 target 非空才继续），但只写工作台通知。 */
  resolvePurchaseGroupTarget() {
    return { chatId: 'inbox', sandbox: false, reason: 'inbox_only' };
  },

  /** 采购单通知里 @经办人的文本（工作台通知正文里的 @ 文本由调用方决定；保留给既有调用方）。 */
  mentionOperatorText(operatorOpenId, content, config = resolvePurchaseGroupNoticeConfig()) {
    return `${renderPurchaseGroupNoticeMention(operatorOpenId, config)}${String(content || '')}`;
  },

  async sendPurchaseGroupNotice(content, options = {}) {
    const correlation = correlationFields(options.correlation);
    try {
      // eslint-disable-next-line global-require
      const { getSharedWorkbenchNotificationService } = require('../workbenchNotificationService');
      const { NOTIFICATION_EVENTS, NOTIFICATION_TEXTS } = require('../../config/notifications');
      getSharedWorkbenchNotificationService().add({
        level: 'info',
        title: NOTIFICATION_EVENTS.purchase_request_created?.title || NOTIFICATION_TEXTS.purchaseFallbackTitle,
        text: String(content || ''),
        batchNo: String(options.batchNo || correlation.batch_no || '').trim(),
        toOpenId: String(options.actorOpenId || '').trim(),
        toName: String(options.actorName || '').trim(),
      });
    } catch (_) { /* 通知写失败不影响主流程 */ }
    return true;
  },

  /** 旧群图片发送入口：群通知链路已删除，不再发任何消息。 */
  // eslint-disable-next-line no-unused-vars
  async sendImage(openId, imageBuffer, receiveIdType = 'open_id', options = {}) {
    return { messageId: '', threadId: '' };
  },

  /** 旧群文字发送入口：群通知链路已删除，不再发任何消息。 */
  // eslint-disable-next-line no-unused-vars
  async sendText(openId, content, receiveIdType = 'open_id', options = {}) {
    return { messageId: '', threadId: '' };
  },
};

module.exports = messaging;
