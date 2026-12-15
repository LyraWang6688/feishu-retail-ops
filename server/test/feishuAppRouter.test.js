'use strict';
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppRouter } = require('../src/services/feishuAppRouter');
const { V1BitableGateway } = require('../src/services/v1BitableGateway');

test('AC-APPR-1 默认来财（agent）；额度用尽自动切来财备份（data）；冷却期内不重复切', async () => {
  let now = 1000;
  const router = createAppRouter({
    agent: { appId: 'agent', appSecret: 'a', source: 'lark_agent' },
    data: { appId: 'data', appSecret: 'd', source: 'data_app' },
    clientFactory: (creds) => ({ tag: creds.appId }),
    now: () => now,
  });
  assert.equal(router.currentSource(), 'agent');
  assert.equal(router.getClient().tag, 'agent');
  assert.equal(router.noteQuotaExceeded(), true);
  assert.equal(router.currentSource(), 'data');
  assert.equal(router.getClient().tag, 'data');
  assert.equal(router.noteQuotaExceeded(), false, '冷却期内不再切');
  now += 5 * 60 * 1000;
  assert.equal(router.switchTo('agent', 'manual'), true);
  assert.equal(router.currentSource(), 'agent');
});

test('AC-APPR-2 没配数据应用 ⇒ 只有生产应用，不切换', () => {
  const router = createAppRouter({
    agent: { appId: 'agent', appSecret: 'a', source: 'lark_agent' },
    data: { appId: 'agent', appSecret: 'a', source: 'lark_agent' },
    clientFactory: (creds) => ({ tag: creds.appId }),
    notify: async () => {},
  });
  assert.equal(router.currentSource(), 'agent');
  assert.equal(router.noteQuotaExceeded(), false);
});

test('AC-APPR-3 gateway：额度错误后自动切到另一个应用，下一次调用成功', async () => {
  const calls = [];
  const clients = {
    data: { bitable: { appTableRecord: { list: async () => { calls.push('data'); return { code: 0, data: { items: [{ record_id: 'p1', fields: {} }], has_more: false } }; } } } },
    agent: { bitable: { appTableRecord: { list: async () => { calls.push('agent'); return { code: 99991403, msg: 'quota' }; } } } },
  };
  const router = createAppRouter({
    agent: { appId: 'agent', appSecret: 'a', source: 'lark_agent' },
    data: { appId: 'data', appSecret: 'd', source: 'data_app' },
    clientFactory: (creds) => clients[creds.appId],
    notify: async () => {},
  });
  const gateway = new V1BitableGateway({ appRouter: router, schema: { appToken: 'app', tables: { product: { tableName: '货品', tableId: 'tbl', fields: {} } } }, writeScheduler: null });
  gateway.tableWithId = () => ({ tableName: '货品', tableId: 'tbl' });
  await assert.rejects(() => gateway.listAll('product'));
  assert.equal(router.currentSource(), 'data');
  const rows = await gateway.listAll('product');
  assert.equal(rows.length, 1);
  assert.deepEqual(calls, ['agent', 'data']);
});
test('AC-APPR-5 两边都额度用尽 ⇒ 停止切换并给出人话错误；次月自动恢复', () => {
  let now = Date.UTC(2026, 11, 15, 0, 0, 0); // 2026-12（上海 12-15 08:00）
  const router = createAppRouter({
    agent: { appId: 'agent', appSecret: 'a', source: 'lark_agent' },
    data: { appId: 'data', appSecret: 'd', source: 'data_app' },
    clientFactory: (creds) => ({ tag: creds.appId }),
    notify: async () => {},
    now: () => now,
  });
  assert.equal(router.noteQuotaExceeded(), true);
  assert.equal(router.currentSource(), 'data');
  assert.equal(router.noteQuotaExceeded(), false);
  assert.equal(router.isBothExhausted(), true);
  assert.throws(() => router.getClient(), /额度/);
  now = Date.UTC(2027, 0, 1, 0, 0, 0); // 2027-01
  assert.equal(router.getClient().tag, 'data');
  assert.equal(router.isBothExhausted(), false);
});