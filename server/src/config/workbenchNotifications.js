'use strict';

/** 工作台站内通知（2026-12-13）：通知箱配置与文案。 */
const WORKBENCH_NOTIFICATIONS = Object.freeze({
  maxEntries: 500,
  // 通知图片保留天数：过期只删图片，通知文字保留；通知被淘汰时图片一起删。
  imageRetentionDays: 90,
  // 花名册「角色」里出现这个名字 ⇒ 超级管理员（可看所有人的通知）。
  superAdminRoleName: '超级管理员',
  levels: Object.freeze({ info: '信息', warning: '提醒', error: '故障' }),
  imageTitles: Object.freeze({ purchase: '采购申请', modify: '采购修改', purchaseReturn: '采购退货', modifiedNote: '已修改', acceptedNote: '已验收', acceptanceComplete: '验收完成' }),
  // 2026-12-17（业务负责人）：图片通知标题要带供应商 + 报货双数，如「采购申请 七匹狼吉祥鸟 6双」。
  // 一批只有一家供应商（业务负责人确认「不会有的」）；这里仍支持用顿号并列，纯属防御。
  imageTitleTemplate: '{title} {items}',
  imageTitleItemTemplate: '{supplier} {pairs}双',
  imageTitleItemSeparator: '、',
  texts: Object.freeze({
    title: '消息通知',
    empty: '还没有通知',
    markAll: '全部已读',
    unread: '未读',
    allRead: '已全部标记为已读',
    loadFailed: '通知加载失败，请稍后重试',
    saveFailed: '标记已读失败，请稍后重试',
    bothExhaustedTitle: '飞书接口额度已用尽',
    bothExhaustedText: '飞书接口额度已用尽，暂时无法读写，请联系管理员或等待额度恢复。',
  }),
});

module.exports = { WORKBENCH_NOTIFICATIONS };
