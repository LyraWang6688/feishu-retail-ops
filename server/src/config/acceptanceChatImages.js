'use strict';

/**
 * 「验收单 → 从飞书聊天选图」：只取所选会话最近 5 张图片。
 * messages 接口单页最大 50 条；最多翻 5 页，避免翻遍整个聊天、白白消耗来财接口额度。
 */
module.exports = Object.freeze({
  imageLimit: 5,
  pageSize: 50,
  maxPages: 5,
  messagesUrl: 'https://open.feishu.cn/open-apis/im/v1/messages',
  texts: Object.freeze({
    authRequired: '需要重新授权，才能读取你选的飞书聊天图片',
    chatIdInvalid: '会话 ID 不对，请重新选择会话',
    messageInvalid: '图片参数不对，请重新选择图片',
    permissionDenied: '来财还没有读取聊天消息的权限，请联系管理员在开发者后台开通后重试',
    imagesFailed: '聊天图片没读到，请稍后再试',
    imageFailed: '这张聊天图片没下载成功，请换一张或稍后再试',
    imageTooLarge: '这张聊天图片超过 10MB，不能作为验收单',
    imagesEmpty: '这个会话最近没有图片，可以换个会话试试',
  }),
});
