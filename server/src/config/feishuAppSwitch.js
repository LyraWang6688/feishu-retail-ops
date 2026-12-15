'use strict';

/**
 * 飞书应用分工与额度切换配置（2026-12-15）。
 * 来财 = LARK_AGENT（主）；来财备份 = FEISHU_DATA_APP（辅）；云盘固定只用来财。
 */
const FEISHU_APP_ROUTING = Object.freeze({
  primary: 'agent',
  backup: 'data',
  driveSource: 'agent',
  labels: Object.freeze({ agent: '来财', data: '来财备份' }),
});

/** 应用额度切换的通知文案（用户可见，放配置）。 */
const FEISHU_APP_SWITCH = Object.freeze({
  title: '【接口额度切换】',
  reasonQuota: '当前应用接口额度用尽（99991403）',
  labels: FEISHU_APP_ROUTING.labels,
  message: '数据读写已从「{from}」切到「{to}」：{reason}',
});

module.exports = { FEISHU_APP_SWITCH, FEISHU_APP_ROUTING };
