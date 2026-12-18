'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const sdk = require('@lark-base-open/faas-sdk');
require(path.join(__dirname, '..', 'dist/field/private/build/index.js'));
const field = sdk.basekit.field;

const optionsOf = (key) => field.formItems.find((item) => item.key === key).props.options.map((item) => item.value);

test('配置表单：TableSelect multiple、范围 all/specified、选择 single/multiple、指定记录、令牌', () => {
  const tableItem = field.formItems.find((item) => item.key === 'targetTables');
  assert.equal(tableItem.component, 'TableSelect');
  assert.equal(tableItem.props.mode, 'multiple');
  assert.equal(tableItem.validator.required, true);
  assert.deepEqual(optionsOf('scopeMode'), ['all', 'specified']);
  assert.deepEqual(optionsOf('selectionMode'), ['single', 'multiple']);
  assert.ok(field.formItems.some((item) => item.key === 'recordIds'));
  assert.ok(field.formItems.some((item) => item.key === 'resolverToken' && item.validator.required));
});

test('execute：多表 + 全部记录 + 多选，POST 到 resolver 并返回摘要/条数/引用', async () => {
  let captured = null;
  const context = { baseID: 'app_x', tableID: 'tbl_src', logID: 'log-1', fetch: async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, count: 2, total: 2, truncated: false, results: [
      { tableId: 'tblA', tableName: '库存流水（旧）', recordId: 'recA', display: '旧流水' },
      { tableId: 'tblB', tableName: '库存流水（新）', recordId: 'recB', display: '新流水' },
    ] }) };
  } };
  const out = await field.execute({ targetTables: [{ id: 'tblA', name: '旧' }, { id: 'tblB', name: '新' }], matchSource: 'recBatch', matchTarget: '关联采购', scopeMode: 'all', selectionMode: 'multiple', displayField: '摘要', resolverToken: 'tok-1' }, context);
  assert.equal(out.code, 0);
  assert.equal(out.data.count, 2);
  assert.equal(typeof out.data.summary, 'string');
  assert.match(out.data.summary, /summaryMany|库存流水/);
  assert.match(out.data.refs, /tblA\trecA\t旧流水/);
  assert.equal(captured.url.includes('/api/field-shortcuts/multi-table-link/resolve'), true);
  assert.equal(captured.init.headers.authorization, 'Bearer tok-1');
  assert.deepEqual(captured.body.targets, [{ id: 'tblA', name: '旧' }, { id: 'tblB', name: '新' }]);
  assert.equal(captured.body.matchTarget, '关联采购');
  assert.equal(captured.body.sourceValue, 'recBatch');
  assert.equal(captured.body.selectionMode, 'multiple');
  assert.equal(captured.body.scopeMode, 'all');
});

test('execute：指定记录 + 单选发送 specified/single；无结果文案', async () => {
  let body = null;
  const context = { fetch: async (_url, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, count: 0, total: 0, truncated: false, results: [] }) }; } };
  const out = await field.execute({ targetTables: 'tblA,tblB', scopeMode: 'specified', recordIds: 'recA, recB', selectionMode: 'single', resolverToken: 't' }, context);
  assert.equal(out.code, 0);
  assert.equal(out.data.count, 0);
  assert.match(out.data.summary, /noResult|未找到/);
  assert.equal(body.selectionMode, 'single');
  assert.equal(body.scopeMode, 'specified');
  assert.equal(body.recordIds, 'recA, recB');
  assert.deepEqual(body.targets, [{ id: 'tblA', name: 'tblA' }, { id: 'tblB', name: 'tblB' }]);
});

test('execute：resolver 401 → AuthorizationError；没有表 → ConfigError', async () => {
  const authFail = await field.execute({ targetTables: [{ id: 'tblA' }], resolverToken: 'wrong' }, { fetch: async () => ({ ok: false, status: 401, text: async () => '{"success":false}' }) });
  assert.equal(authFail.code, sdk.FieldCode.AuthorizationError);
  const noTables = await field.execute({ targetTables: [], resolverToken: 't' }, { fetch: async () => { throw new Error('should not call'); } });
  assert.equal(noTables.code, sdk.FieldCode.ConfigError);
});
