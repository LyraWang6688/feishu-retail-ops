'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  personOfRow, buildStaffPairs, syncStaffPairs,
} = require('../scripts/sync-person-openid-map');

const FIELD = '姓名';
const row = (id, openId, name) => ({
  record_id: id, fields: { [FIELD]: [{ id: openId, name }] },
});

test('AC-PMS1 两份花名册按 record_id 配对，得到同一员工在两个应用下的 open_id', () => {
  const dataRows = [row('rec_a', 'ou_data_a', '王颖'), row('rec_b', 'ou_data_b', '王奥')];
  const agentRows = [row('rec_a', 'ou_agent_a', '王颖'), row('rec_b', 'ou_agent_b', '王奥')];
  assert.deepEqual(personOfRow(dataRows[0], FIELD), { id: 'ou_data_a', name: '王颖' });
  const { pairs, skipped } = buildStaffPairs({ dataRows, agentRows, fieldName: FIELD });
  assert.equal(skipped.length, 0);
  assert.deepEqual(pairs.map((item) => [item.recordId, item.dataId, item.agentId]), [
    ['rec_a', 'ou_data_a', 'ou_agent_a'],
    ['rec_b', 'ou_data_b', 'ou_agent_b'],
  ]);
});

test('AC-PMS2 缺一侧 open_id 的员工计入 skipped，不写映射', () => {
  const dataRows = [row('rec_a', 'ou_data_a', '王颖'), row('rec_b', 'ou_data_b', '王奥')];
  const agentRows = [row('rec_a', 'ou_agent_a', '王颖'), { record_id: 'rec_b', fields: { [FIELD]: [] } }];
  const { pairs, skipped } = buildStaffPairs({ dataRows, agentRows, fieldName: FIELD });
  assert.equal(pairs.length, 1);
  assert.deepEqual(skipped, [{ recordId: 'rec_b', name: '王奥', missing: 'agent' }]);
});

test('AC-PMS3 syncStaffPairs 复用 remember 写入，dry-run 不写', () => {
  const dataRows = [row('rec_a', 'ou_data_a', '王颖'), row('rec_b', 'ou_data_b', '王奥')];
  const agentRows = [row('rec_a', 'ou_agent_a', '王颖'), row('rec_b', 'ou_agent_b', '王奥')];
  const calls = [];
  const remember = (agentId, dataId) => { calls.push([agentId, dataId]); return true; };
  const dry = syncStaffPairs({ dataRows, agentRows, fieldName: FIELD, remember, dryRun: true });
  assert.equal(dry.paired, 2); assert.equal(dry.remembered, 0); assert.deepEqual(calls, []);
  const real = syncStaffPairs({ dataRows, agentRows, fieldName: FIELD, remember });
  assert.equal(real.remembered, 2);
  assert.deepEqual(calls, [['ou_agent_a', 'ou_data_a'], ['ou_agent_b', 'ou_data_b']]);
});

test('AC-PMS4 脚本用两套应用各读一次花名册，且不写飞书表', () => {
  const source = fs.readFileSync(path.join(__dirname, '../scripts/sync-person-openid-map.js'), 'utf8');
  assert.match(source, /router\.getClientFor\(source\)/);
  assert.match(source, /Promise\.all\(\[read\('data'\), read\('agent'\)\]\)/);
  assert.equal(source.includes(".update('staff'"), false);
  assert.equal(source.includes(".create('staff'"), false);
});
