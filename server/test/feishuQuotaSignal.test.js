'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppRouter, setSharedAppRouter, resetSharedAppRouter } = require('../src/services/feishuAppRouter');
const { larkLogger } = require('../src/utils/larkLogger');

test('AC-APPR-4 别的应用（如 IM 卡片）的 429 不许切 Bitable；只有本应用额度错误才切', () => {
  const router = createAppRouter({
    agent: { appId: 'agent', appSecret: 'a', source: 'lark_agent' },
    data: { appId: 'data', appSecret: 'd', source: 'data_app' },
    clientFactory: (creds) => ({ tag: creds.appId }),
    notify: async () => {},
  });
  setSharedAppRouter(router);
  try {
    larkLogger.error([{ message: 'Request failed with status code 429', response: { status: 429, data: { code: 99991403 } } }]);
    assert.equal(router.currentSource(), 'agent', 'IM/卡片的 429 不得切 Bitable');
    assert.equal(router.noteQuotaExceeded(undefined, 'data'), false, '非当前应用的错误不许切');
    assert.equal(router.noteQuotaExceeded(undefined, 'agent'), true, '本应用报额度用尽才切');
    assert.equal(router.currentSource(), 'data');
  } finally {
    resetSharedAppRouter();
  }
});
