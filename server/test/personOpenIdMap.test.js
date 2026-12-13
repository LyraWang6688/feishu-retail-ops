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