'use strict';

/**
 * 来财应用的用户 access_token（只给「验收单从飞书聊天选图」用）。
 *
 * - 登录回调完成后 remember：存 access_token / refresh_token / 过期时间。
 * - 取消息前 getUserAccessToken：快过期时才刷新；refresh_token 一次有效，刷新结果覆盖旧值。
 * - 进程内 Map：部署/重启后丢失 → 页面会提示重新登录授权。
 */

const TENANT_TOKEN_URL = 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal';
const REFRESH_URL = 'https://open.feishu.cn/open-apis/authen/v1/refresh_access_token';
const EXPIRY_SKEW_MS = 60 * 1000;

const tokens = new Map();
const refreshing = new Map();

const text = (value) => String(value ?? '').trim();
const unwrap = (body) => (body && typeof body === 'object' && body.data && typeof body.data === 'object'
  ? body.data : (body || {}));

const rememberUserAccessToken = (openId, token, now = Date.now()) => {
  const id = text(openId);
  const accessToken = text(token?.access_token);
  if (!id || !accessToken) return false;
  tokens.set(id, {
    accessToken,
    accessExpiresAt: now + (Number(token?.expires_in) || 7200) * 1000,
    refreshToken: text(token?.refresh_token),
    refreshExpiresAt: Number(token?.refresh_expires_in) > 0
      ? now + Number(token.refresh_expires_in) * 1000 : 0,
  });
  return true;
};

const clearUserAccessToken = (openId) => tokens.delete(text(openId));
const _resetUserAccessTokensForTest = () => { tokens.clear(); refreshing.clear(); tenantCache = { token: '', expiresAt: 0 }; };

let tenantCache = { token: '', expiresAt: 0 };

const tenantAccessToken = async () => {
  if (tenantCache.token && tenantCache.expiresAt > Date.now() + EXPIRY_SKEW_MS) return tenantCache.token;
  const response = await fetch(TENANT_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      app_id: process.env.LARK_AGENT_APP_ID,
      app_secret: process.env.LARK_AGENT_APP_SECRET,
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.code) {
    throw Object.assign(new Error(body.msg || 'tenant_access_token_failed'), { code: body.code });
  }
  const token = text(body.tenant_access_token);
  if (!token) throw new Error('tenant_access_token_empty');
  tenantCache = { token, expiresAt: Date.now() + (Number(body.expire) || 7200) * 1000 };
  return token;
};

const refreshUserToken = async (openId, previous) => {
  const appAccessToken = await tenantAccessToken();
  const response = await fetch(REFRESH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${appAccessToken}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: previous.refreshToken }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.code) {
    throw Object.assign(new Error(body.msg || 'refresh_user_access_token_failed'), { code: body.code });
  }
  const data = unwrap(body);
  if (!rememberUserAccessToken(openId, data)) throw new Error('refresh_user_access_token_empty');
  return tokens.get(openId).accessToken;
};

const getUserAccessToken = async (openId) => {
  const id = text(openId);
  if (!id) return '';
  const entry = tokens.get(id);
  if (!entry) return '';
  if (entry.accessExpiresAt > Date.now() + EXPIRY_SKEW_MS) return entry.accessToken;
  if (!entry.refreshToken) return '';
  if (entry.refreshExpiresAt && entry.refreshExpiresAt <= Date.now()) return '';
  if (refreshing.has(id)) return refreshing.get(id);
  const pending = refreshUserToken(id, entry).finally(() => refreshing.delete(id));
  refreshing.set(id, pending);
  return pending;
};

module.exports = {
  rememberUserAccessToken,
  getUserAccessToken,
  clearUserAccessToken,
  _resetUserAccessTokensForTest,
};
