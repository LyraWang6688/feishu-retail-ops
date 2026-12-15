'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  rememberUserAccessToken, getUserAccessToken, _resetUserAccessTokensForTest,
} = require('../src/services/feishuUserAccessTokenService');

const json = (body) => ({ ok: true, json: async () => body });

test('用户 token：没过期直接用；过期后用 refresh_token 换一次新 token', async () => {
  _resetUserAccessTokensForTest();
  const realNow = Date.now;
  const realFetch = global.fetch;
  const realId = process.env.LARK_AGENT_APP_ID;
  const realSecret = process.env.LARK_AGENT_APP_SECRET;
  let clock = 1_765_000_000_000;
  const calls = [];
  Date.now = () => clock;
  process.env.LARK_AGENT_APP_ID = 'cli_lai_cai_test';
  process.env.LARK_AGENT_APP_SECRET = 'secret_lai_cai_test';
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), body: options?.body ? JSON.parse(options.body) : null, auth: options?.headers?.Authorization || '' });
    if (String(url).includes('tenant_access_token')) return json({ code: 0, tenant_access_token: 'app-token-1', expire: 7200 });
    if (String(url).includes('refresh_access_token')) return json({ code: 0, data: { access_token: 'u-new', expires_in: 7200, refresh_token: 'ur-2', refresh_expires_in: 30 * 24 * 3600 } });
    throw new Error(`unexpected fetch ${url}`);
  };
  try {
    assert.equal(rememberUserAccessToken('ou_1', {
      access_token: 'u-old', expires_in: 100, refresh_token: 'ur-1', refresh_expires_in: 30 * 24 * 3600,
    }), true);
    assert.equal(await getUserAccessToken('ou_1'), 'u-old', '没过期不发请求');
    assert.equal(calls.length, 0);
    clock += 100 * 1000;
    assert.equal(await getUserAccessToken('ou_1'), 'u-new', '过期后刷新拿到新 token');
    assert.equal(calls.length, 2, '先 app token 再 refresh，各一次');
    assert.equal(calls[0].url, 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal');
    assert.deepEqual(calls[0].body, { app_id: 'cli_lai_cai_test', app_secret: 'secret_lai_cai_test' });
    assert.equal(calls[1].url, 'https://open.feishu.cn/open-apis/authen/v1/refresh_access_token');
    assert.equal(calls[1].auth, 'Bearer app-token-1');
    assert.deepEqual(calls[1].body, { grant_type: 'refresh_token', refresh_token: 'ur-1' });
    assert.equal(await getUserAccessToken('ou_1'), 'u-new', '刷新后同一份 token 继续用');
    assert.equal(calls.length, 2, '不重复刷');
    clock += 7200 * 1000 + 60 * 1000;
    await getUserAccessToken('ou_1');
    assert.equal(calls[3].body.refresh_token, 'ur-2', '下次要用刷新后的新 refresh_token');
  } finally {
    Date.now = realNow;
    global.fetch = realFetch;
    process.env.LARK_AGENT_APP_ID = realId;
    process.env.LARK_AGENT_APP_SECRET = realSecret;
    _resetUserAccessTokensForTest();
  }
});

test('用户 token：没存过 → 空串；remember 没 access_token 不记', async () => {
  _resetUserAccessTokensForTest();
  assert.equal(await getUserAccessToken('ou_missing'), '');
  assert.equal(rememberUserAccessToken('ou_1', {}), false);
  assert.equal(await getUserAccessToken('ou_1'), '');
});
