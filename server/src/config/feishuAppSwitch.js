'use strict';

/** 应用额度切换的通知文案（用户可见，放配置）。 */
const FEISHU_APP_SWITCH = Object.freeze({
  title: '【接口额度切换】',
  reasonQuota: '当前应用接口额度用尽（99991403）',
  labels: Object.freeze({ data: '数据应用（测试）', agent: '生产应用' }),
  message: '多维表格读写已从「{from}」切到「{to}」：{reason}',
});

module.exports = { FEISHU_APP_SWITCH };