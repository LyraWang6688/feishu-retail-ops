const getLarkAgentCredentials = () => {
  const agentAppId = process.env.LARK_AGENT_APP_ID || '';
  const agentAppSecret = process.env.LARK_AGENT_APP_SECRET || '';
  if (!agentAppId || !agentAppSecret) {
    throw new Error('新飞书应用必须同时配置 LARK_AGENT_APP_ID 和 LARK_AGENT_APP_SECRET，禁止回退到旧租户凭证');
  }
  return {
    appId: agentAppId,
    appSecret: agentAppSecret,
    source: 'lark_agent',
  };
};

/**
 * 数据应用凭证（2026-12-13）：只给**飞书多维表格读写**用，解决生产租户接口额度用尽。
 *
 * 背景：业务负责人把「来财备份」（另一个租户的测试应用）加成了生产 Base 的
 *   文档应用（可编辑）⇒ 它的 tenant_access_token 能读写同一张 Base。
 *   ⇒ 把 Bitable 的读/写/附件都记到**它的租户额度**上；登录 / 群消息 / 事件订阅
 *     仍用 `LARK_AGENT_*`（生产应用），身份不变。
 *
 * 没配（或只配一半）⇒ 回退 `LARK_AGENT_*`，行为与现在逐字一致。
 */
const getDataAppCredentials = () => {
  const dataAppId = String(process.env.FEISHU_DATA_APP_ID || '').trim();
  const dataAppSecret = String(process.env.FEISHU_DATA_APP_SECRET || '').trim();
  if (dataAppId && dataAppSecret) {
    return { appId: dataAppId, appSecret: dataAppSecret, source: 'data_app' };
  }
  return getLarkAgentCredentials();
};

module.exports = {
  getLarkAgentCredentials,
  getDataAppCredentials,
};
