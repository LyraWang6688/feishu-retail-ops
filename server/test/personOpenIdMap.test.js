'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { remember, resolve, FILE } = require('../src/services/personOpenIdMap');
const { person } = require('../src/services/v1ReferenceResolver');

test('AC-PMAP 登录 open_id → 花名册 open_id：写人员字段前翻译', () => {
  try { fs.rmSync(FILE, { force: true }); } catch (_) { /* 首次运行没有文件 */ }
  assert.equal(remember('ou_login_ns', 'ou_staff_ns'), true);
  assert.equal(resolve('ou_login_ns'), 'ou_staff_ns');
  assert.equal(resolve('ou_unknown'), 'ou_unknown');
  assert.deepEqual(person('ou_login_ns'), [{ id: 'ou_staff_ns' }]);
  assert.equal(person(''), undefined);
});
test('AC-PMAP-2 切到生产应用时不翻译（原样用生产 open_id）', () => {
  const { createAppRouter, setSharedAppRouter, resetSharedAppRouter } = require('../src/services/feishuAppRouter');
  const router = createAppRouter({
    agent: { appId: 'agent', appSecret: 'a', source: 'lark_agent' },
    data: { appId: 'data', appSecret: 'd', source: 'data_app' },
    clientFactory: (creds) => ({ tag: creds.appId }),
    notify: async () => {},
  });
  setSharedAppRouter(router);
  try {
    router.switchTo('agent', 'test');
    assert.equal(resolve('ou_login_ns'), 'ou_login_ns', '生产应用不翻译');
    assert.deepEqual(person('ou_login_ns'), [{ id: 'ou_login_ns' }]);
    router.switchTo('data', 'test');
    assert.equal(resolve('ou_login_ns'), 'ou_staff_ns', '数据应用才翻译');
  } finally {
    resetSharedAppRouter();
  }
});
test('AC-PMAP-3 canonical：同一人的 data/agent id 都能还原', () => {
  const { canonicalOf, idsOf } = require('../src/services/personOpenIdMap');
  assert.equal(canonicalOf('ou_staff_ns'), 'ou_staff_ns');
  assert.equal(canonicalOf('ou_login_ns'), 'ou_staff_ns');
  assert.deepEqual([...idsOf('ou_login_ns')].sort(), ['ou_login_ns', 'ou_staff_ns']);
});

test('AC-PMATCH 统一人员判定：跨应用 id 都能命中，未登记字段不猜', () => {
  const { personFieldMatches } = require('../src/services/personFieldService');
  assert.equal(personFieldMatches({ tableKey: 'purchaseOrderBatch', fieldKey: 'reportedBy', value: [{ id: 'ou_staff_ns' }], operatorOpenId: 'ou_login_ns' }), true);
  assert.equal(personFieldMatches({ tableKey: 'purchaseOrderBatch', fieldKey: 'reportedBy', value: [{ id: 'ou_login_ns' }], operatorOpenId: 'ou_staff_ns' }), true);
  assert.equal(personFieldMatches({ tableKey: 'purchaseOrderBatch', fieldKey: 'reportedBy', value: [{ id: 'ou_other' }], operatorOpenId: 'ou_login_ns' }), false);
  assert.equal(personFieldMatches({ tableKey: 'unknown', fieldKey: 'x', value: [{ id: 'ou_login_ns' }], operatorOpenId: 'ou_login_ns' }), false);
});