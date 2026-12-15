'use strict';

/**
 * 「验收单 → 从飞书聊天选图」需要的用户授权 scope（来财应用）。
 * 只在用户主动点选图、且当前 token 不够用时的增量授权用；不改变普通工作台登录。
 */
const CHAT_IMAGE_SCOPE_PARAM = 'chatImages';
const CHAT_IMAGE_USER_SCOPES = Object.freeze([
  // 读单聊/群聊的历史消息（用户身份）
  'im:message:readonly',
  // 以用户身份读单聊消息 / 群聊消息（2026 版接口要求的补充权限）
  'im:message.p2p_msg:get_as_user',
  'im:message.group_msg:get_as_user',
]);

module.exports = { CHAT_IMAGE_SCOPE_PARAM, CHAT_IMAGE_USER_SCOPES };
