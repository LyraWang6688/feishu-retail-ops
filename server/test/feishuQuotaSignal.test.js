'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppRouter, setSharedAppRouter, resetSharedAppRouter } = require('../src/services/feishuAppRouter');
const { larkLogger } = require('../src/utils/larkLogger');

test('AC-APPR-4 SDK 429 / 99991403 会触发自动切换（不只是业务响应 code）', () => {
  const notes = [];
  const router = createAppRouter({
    agent: { appId: 'agent', appSecret: 'a', source: 'lark_agent' },
    data: { appId: 'data', appSecret: 'd', source: 'data_app' },
    clientFactory: (creds) => ({ tag: creds.appId }),
    notify: async (info) => { notes.push(info); },
  });
  setSharedAppRouter(router);
  try {
    assert.equal(router.currentSource(), 'data');
    larkLogger.error([{ message: 'Request failed with status code 429', response: { status: 429, data: { code: 99991403, msg: "This month's API call quota has been exceeded" } } }]);
    assert.equal(router.currentSource(), 'agent', '429 也要触发切换');
    assert.equal(router.currentSource(), 'agent');
  } finally {
    resetSharedAppRouter();
  }
});