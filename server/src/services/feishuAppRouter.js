'use strict';

/**
 * 飞书应用路由器（2026-12-13）：Bitable/云盘读写可在「数据应用」与「生产应用」之间切换。
 *
 * 规则：
 *   · 默认优先数据应用（如果配了 FEISHU_DATA_APP_*），否则生产应用；
 *   · 观察到某个应用额度用尽（99991403）⇒ 切到另一个（冷却 5 分钟，防抖动）；
 *   · 切换后发一条群通知（尽力而为：优先生产应用发送；失败只记 warn）。
 *   · 只服务 gateway 的 Bitable/云盘；登录、群消息、事件订阅仍走生产应用。
 */
const lark = require('@larksuiteoapi/node-sdk');
const { getLarkAgentCredentials, getDataAppCredentials } = require('../config/larkAgent');
const { NOTIFICATION_TARGETS } = require('../config/notifications');
const { FEISHU_APP_SWITCH } = require('../config/feishuAppSwitch');
const { WORKBENCH_NOTIFICATIONS } = require('../config/workbenchNotifications');
const { larkLogger } = require('../utils/larkLogger');
const { isQuotaError } = require('./feishuQuotaSignal');
const { logInfo, logWarn } = require('../utils/logger');

const SOURCE_LABEL = (source) => FEISHU_APP_SWITCH.labels[source] || source;
/** 上海时间的年月（YYYY-MM）；次月 1 号自动恢复用它判断。 */
const shanghaiMonthOf = (ms) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit',
}).format(new Date(ms)).slice(0, 7);

class BothExhaustedError extends Error {
  constructor() {
    super(WORKBENCH_NOTIFICATIONS.texts.bothExhaustedText);
    this.name = 'BothExhaustedError';
    this.bothExhausted = true;
    this.statusCode = 503;
  }
}

const createAppRouter = (options = {}) => {
  const agent = options.agent || getLarkAgentCredentials();
  const data = options.data || getDataAppCredentials();
  const hasData = data && data.source === 'data_app';
  const sources = { agent };
  if (hasData) sources.data = data;
  const now = options.now || Date.now;
  const cooldownMs = Number(options.cooldownMs) > 0 ? Number(options.cooldownMs) : 5 * 60 * 1000;
  const clients = new Map();
  const sourceLogger = (source) => ({
    error: (...args) => {
      larkLogger.error(...args);
      // 只有「这个应用自己」报额度用尽才算数；别的应用（如 IM 卡片）的 429 不许切 Bitable。
      if (isQuotaError(args)) {
        logWarn('feishu.app.quota_error', {
          source,
          app_id: String(sources[source]?.appId || ''),
          app_source: String(sources[source]?.source || ''),
        });
        noteQuotaExceeded(undefined, source);
      }
    },
    warn: (...args) => larkLogger.warn(...args),
    info: (...args) => larkLogger.info(...args),
    debug: () => {},
    trace: () => {},
  });
  const makeClient = options.clientFactory || ((creds, source) => new lark.Client({
    appId: creds.appId, appSecret: creds.appSecret, logger: sourceLogger(source),
  }));
  const clientOf = (source) => {
    if (!clients.has(source)) clients.set(source, makeClient(sources[source], source));
    return clients.get(source);
  };
  let current = hasData ? 'data' : 'agent';
  let lastSwitchAt = -Infinity; // 从未切换过（不能用 0：注入时钟从 0/1000 开始时会被冷却误判）
  const quotaFailedAt = {};
  let exhaustedMonth = '';
  const notifyInbox = (level, title, text) => {
    try {
      // eslint-disable-next-line global-require
      const { getSharedWorkbenchNotificationService } = require('./workbenchNotificationService');
      getSharedWorkbenchNotificationService().add({ level, title, text, toOpenId: '' });
    } catch (_) { /* 通知箱写失败不影响主流程 */ }
  };
  const notify = options.notify || (async ({ from, to, reason }) => {
    const chatId = String(process.env.NOTIFY_GROUP_CHAT_ID || process.env.PURCHASE_CHAT_ID || '').trim();
    if (!chatId) return false;
    // 用生产应用发（它是群成员；数据应用可能不在群里）。发不出去只 warn。
    const agentClient = clientOf('agent');
    const text = (FEISHU_APP_SWITCH.title + '\n' + FEISHU_APP_SWITCH.message)
      .replace('{from}', SOURCE_LABEL(from)).replace('{to}', SOURCE_LABEL(to)).replace('{reason}', reason);
    const res = await agentClient.im.message.create({
      params: { receive_id_type: NOTIFICATION_TARGETS.group.receiveIdType },
      data: { receive_id: chatId, msg_type: 'text', content: JSON.stringify({ text }) },
    });
    if (res && res.code !== 0) throw new Error('notify failed ' + res.code);
    return true;
  });

  const getClient = () => {
    if (exhaustedMonth) {
      const month = shanghaiMonthOf(now());
      if (month > exhaustedMonth) {
        exhaustedMonth = '';
        Object.keys(quotaFailedAt).forEach((key) => delete quotaFailedAt[key]);
        logInfo('feishu.app.recovered', { month });
      } else {
        throw new BothExhaustedError();
      }
    }
    return clientOf(current);
  };
  const currentSource = () => current;

  const switchTo = (target, reason) => {
    if (!sources[target] || target === current) return false;
    const from = current;
    current = target;
    lastSwitchAt = now();
    logInfo('feishu.app.switched', { from, to: target, reason });
    notifyInbox('warning', FEISHU_APP_SWITCH.title, FEISHU_APP_SWITCH.message
      .replace('{from}', SOURCE_LABEL(from)).replace('{to}', SOURCE_LABEL(target)).replace('{reason}', reason));
    Promise.resolve()
      .then(() => notify({ from, to: target, reason }))
      .catch((error) => logWarn('feishu.app.switch_notify_failed', { error: String(error?.message || error).slice(0, 200) }));
    return true;
  };

  /** 观察到额度用尽：切到另一个应用（冷却期内不重复切）。 */
  const noteQuotaExceeded = (reason = FEISHU_APP_SWITCH.reasonQuota, source = current) => {
    const month = shanghaiMonthOf(now());
    if (exhaustedMonth && month <= exhaustedMonth) return false;
    if (source !== current) return false;
    const at = now();
    quotaFailedAt[source] = at;
    const other = current === 'data' ? 'agent' : 'data';
    // 另一个应用最近 30 分钟也报过额度用尽 ⇒ 两边都空：停止切换，直接提示。
    if (sources[other] && quotaFailedAt[other] && at - quotaFailedAt[other] < 30 * 60 * 1000) {
      exhaustedMonth = month;
      logInfo('feishu.app.both_exhausted', { month });
      notifyInbox('error', WORKBENCH_NOTIFICATIONS.texts.bothExhaustedTitle, WORKBENCH_NOTIFICATIONS.texts.bothExhaustedText);
      return false;
    }
    if (at - lastSwitchAt < cooldownMs) return false;
    return switchTo(other, reason);
  };

  return { getClient, currentSource, switchTo, noteQuotaExceeded, sources: Object.keys(sources), isBothExhausted: () => Boolean(exhaustedMonth) };
};

let shared = null;
const getSharedAppRouter = () => {
  if (!shared) shared = createAppRouter();
  return shared;
};
const resetSharedAppRouter = () => { shared = null; };
// 仅测试：注入一个自定义 router（避免测试里真的去连飞书发通知）。
const setSharedAppRouter = (router) => { shared = router; };

module.exports = { createAppRouter, getSharedAppRouter, resetSharedAppRouter, setSharedAppRouter, BothExhaustedError };