'use strict';

/**
 * 飞书应用分工与额度切换配置（2026-12-15）。
 * 来财 = LARK_AGENT（主）；来财备份 = FEISHU_DATA_APP（辅）。
 * 分类：Bitable 数据读写 + 给 Bitable 附件用的「上传素材」走可切换的当前应用（primary/backup）；
 * 云盘文件操作（文件夹/归档等）固定来财（driveSource）。2026-12-17 实测来财备份也能调 upload_all。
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
  reasonQuota: '接口额度用尽（99991403）',
  labels: FEISHU_APP_ROUTING.labels,
  message: '「{from}」{reason}，数据读写已切换到「{to}」',
});

module.exports = { FEISHU_APP_SWITCH, FEISHU_APP_ROUTING };