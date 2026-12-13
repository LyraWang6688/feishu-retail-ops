'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { remember, resolve } = require('../src/services/personOpenIdMap');
const { person } = require('../src/services/v1ReferenceResolver');

test('AC-PMAP 登录 open_id → 花名册 open_id：写人员字段前翻译', () => {
  assert.equal(remember('ou_login_ns', 'ou_staff_ns'), true);
  assert.equal(resolve('ou_login_ns'), 'ou_staff_ns');
  assert.equal(resolve('ou_unknown'), 'ou_unknown');
  assert.deepEqual(person('ou_login_ns'), [{ id: 'ou_staff_ns' }]);
  assert.equal(person(''), undefined);
});