'use strict';

/**
 * 统一通知配置（2026-12-22：只剩工作台站内通知 inbox）。
 *
 * 2026-12-14 删除群消息通知链路；2026-12-22 把最后的 private 事件（observability_alert /
 * lark_event_heartbeat）改为 inbox，并删除 private 目标与 notificationService 的飞书发送分支。
 * 现在所有事件只写工作台通知，不再调用任何 IM / CardKit 发消息接口。
 *
 * 事件只声明目标 / 标题等，不各自读 process.env；单事件开关保持移除。
 */
const NOTIFICATION_TARGETS = Object.freeze({
  inbox: Object.freeze({ receiveIdType: 'inbox', label: '工作台通知' }),
});

/**
 * 事件注册表。
 * ⚠️ 这里**没有** `enabled` / `masterEnv` —— 事件被触发就发（2026-11-11 业务负责人口径）；
 * 功能级总开关（是否启用整块能力）在各自入口判断，不在这里。
 * 2026-12-22：旧的 `card` 字段只保留作历史元数据，不再发送飞书卡片。
 */
const NOTIFICATION_EVENTS = Object.freeze({
  async_job_failed: Object.freeze({
    target: 'inbox', format: 'card', card: 'async_job_failed', title: '【异步写入失败】',
  }),
  observability_alert: Object.freeze({
    target: 'inbox', format: 'text', title: '【观测告警】', inboxLevel: 'error',
  }),
  lark_event_heartbeat: Object.freeze({
    target: 'inbox', format: 'text', title: '【飞书事件心跳】',
  }),
  purchase_request_created: Object.freeze({
    target: 'inbox', format: 'text', card: 'purchase_request_created', title: '【采购申请】',
  }),
  purchase_return_created: Object.freeze({
    target: 'inbox', format: 'text', card: 'purchase_return_created', title: '【采购退货】',
  }),
  // ⭐ 2026-11-09（业务负责人定）：「批量打印」表单自动打印时**失败 / 跳过**的汇总通知
  //   （同一条表单记录汇总成**一条**，写工作台消息通知；文本格式，不建卡片）。
  label_print_failed: Object.freeze({
    target: 'inbox', format: 'text', card: 'label_print_failed', title: '【标签打印】',
  }),
  // 2026-12-20：团购券平台结算结果只写工作台消息通知（无操作人 → 系统级 inbox）。
  voucher_settlement: Object.freeze({
    target: 'inbox', format: 'text', card: 'voucher_settlement', title: '【团购券已结算】',
  }),
});


// 用户可见文案（service 层不许写中文；错误文案也在这里）。
const NOTIFICATION_TEXTS = Object.freeze({
  defaultTitle: '通知',
  purchaseFallbackTitle: '采购通知',
  asyncJobFallbackTitle: '异步写入失败',
  alertFallbackTitle: '观测告警',
  inboxOrderPrefix: '单号 {no}；',
  cardUnsupported: '飞书客户端不支持 CardKit 创建卡片',
  cardCreateFailed: '创建卡片实体',
  cardMissingId: '创建卡片实体未返回 card_id',
  messageUnsupported: '飞书客户端不支持发送消息',
  textSendFailed: '发送文本失败',
  textMissingId: '发送文本未返回 message_id',
  messageSendFailed: '发送通知卡片',
  messageMissingId: '发送通知卡片未返回 message_id',
  targetMissing: '通知目标缺少 receiveId / receiveIdType',
  updateUnsupported: '飞书客户端不支持 CardKit 更新卡片',
  updateMissingId: '更新通知卡片缺少 card_id',
  cardUpdateFailed: '更新通知卡片',
});
const eventOf = (name) => NOTIFICATION_EVENTS[String(name || '')] || null;

/**
 * 解析一个通知事件。2026-12-22 起所有事件唯一目标是 inbox，不再读任何私聊/群聊环境变量。
 * @returns {{event:string, enabled:boolean, target:string, receiveIdType:string, reason:string}}
 */
const resolveNotification = (event) => {
  const definition = eventOf(event);
  if (!definition) {
    return { event: String(event || ''), enabled: false, target: '', receiveIdType: '',
      receiveId: '', chatId: '', openId: '', sourceEnv: '', reason: 'unknown_event' };
  }
  if (definition.target !== 'inbox') {
    return { event, enabled: false, target: definition.target || '', receiveIdType: '',
      receiveId: '', chatId: '', openId: '', sourceEnv: '', reason: 'unknown_target' };
  }
  return { event, enabled: true, target: 'inbox', receiveIdType: 'inbox', receiveId: '', chatId: '', openId: '', sourceEnv: '', reason: 'ok' };
};

module.exports = {
  NOTIFICATION_TARGETS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_TEXTS,
  resolveNotification
};
