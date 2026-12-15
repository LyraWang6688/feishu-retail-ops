/**
 * 「验收单 → 从飞书聊天选图」前端配置（2026-12-15）。
 * 只取所选会话最近 5 张图片；服务端用当前登录人的来财 user_access_token 读消息。
 */
export const ACCEPTANCE_CHAT = Object.freeze({
  imageLimit: 5,
  scopeParam: 'chatImages',
  endpoints: Object.freeze({
    signature: '/api/workbench/lark/jsapi-signature',
    list: '/api/workbench/purchase/arrivals/chat-images',
    image: '/api/workbench/purchase/arrivals/chat-image',
  }),
  texts: Object.freeze({
    button: '从飞书聊天选图',
    choosing: '正在打开飞书会话列表…',
    loading: '正在读取这个会话最近的图片…',
    downloading: '正在下载选中的聊天图片…',
    authRedirect: '需要授权读取聊天图片，正在跳转…',
    cancelled: '已取消选择会话。',
    chooseFailed: '没能选择会话，请再试一次。',
    empty: '这个会话最近没有图片，可以换个会话试试。',
    failed: '聊天图片没读到，请稍后再试。',
    downloadFailed: '选中的聊天图片没下载成功，请再试一次。',
    noSlots: '验收单最多 5 张，现在已经满了；请先删掉一张再来选。',
    tooMany: '最多还能添加 {left} 张，请少选一点。',
    dialogTitle: '从飞书聊天选择验收单',
    dialogDesc: '「{name}」最近 {count} 张图片 · 还能添加 {left} 张',
    dialogConfirm: '添加为验收单',
    dialogCancel: '取消',
    dialogClose: '关闭',
    selectedCount: '已选 {count} 张',
    added: '已添加 {count} 张聊天图片，请确认后提交。',
    imageAlt: '聊天图片 {index}',
    chooseChatTitle: '选择会话',
    chooseChatConfirm: '下一步',
    chooseChatDesc: '接下来会显示这个会话最近发送的 5 张图片，供你选择验收单。',
    noSdk: '请在飞书客户端里打开这个页面，再点「从飞书聊天选图」。',
    sdkTimeout: '飞书没有响应，请退出这个页面重新进入后再试。',
    dataTransferMissing: '当前客户端不支持把聊天图片加到验收单里，请用拍照或从相册选择。',
  }),
});
