'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createFieldShortcutResolver } = require('../src/services/fieldShortcutResolver');
const { createFieldShortcutResolverRouter } = require('../src/routes/fieldShortcutResolver');

const link = (...ids) => [{ record_ids: ids, text: 'link' }];
const records = {
  tblOld: [
    { record_id: 'recOld1', fields: { '关联采购': link('recBatch'), '摘要': '旧表流水 1' } },
    { record_id: 'recOld2', fields: { '关联采购': link('recOther'), '摘要': '旧表流水 2' } },
  ],
  tblNew: [
    { record_id: 'recNew1', fields: { '关联采购': link('recBatch'), '摘要': '新表流水 1' } },
    { record_id: 'recNew2', fields: { '关联采购': link('recBatch'), '摘要': '新表流水 2' } },
  ],
};
const make = (extra = {}) => createFieldShortcutResolver({
  gateway: {},
  listRecords: async (_gateway, tableId) => records[tableId] || [],
  cacheTtlMs: 0,
  ...extra,
});
const targets = [{ id: 'tblOld', name: '库存流水（旧）' }, { id: 'tblNew', name: '库存流水（新）' }];

test('多表 + 全部记录 + 字段匹配 + 多选：跨表合并，返回多条', async () => {
  const out = await make().resolve({ targets, selectionMode: 'multiple', scopeMode: 'all', matchTarget: '关联采购', sourceValue: 'recBatch', displayField: '摘要' });
  assert.equal(out.total, 3);
  assert.equal(out.count, 3);
  assert.deepEqual(out.results.map((r) => r.display), ['旧表流水 1', '新表流水 1', '新表流水 2']);
  assert.deepEqual(out.results.map((r) => r.tableId), ['tblOld', 'tblNew', 'tblNew']);
});
test('单选：只取第一条并标记 truncated', async () => {
  const out = await make().resolve({ targets, selectionMode: 'single', scopeMode: 'all', matchTarget: '关联采购', sourceValue: 'recBatch' });
  assert.equal(out.count, 1);
  assert.equal(out.total, 3);
  assert.equal(out.truncated, true);
});
test('指定记录：可跨多表按 record_id 指定，不要求匹配字段', async () => {
  const out = await make().resolve({ targets, selectionMode: 'multiple', scopeMode: 'specified', recordIds: 'recOld2, recNew1\nrecOld2', displayField: '摘要' });
  assert.deepEqual(out.results.map((r) => r.recordId), ['recOld2', 'recNew1']);
  assert.equal(out.truncated, false);
});
test('指定记录且同时匹配：取交集；无匹配字段时给出明确参数错误', async () => {
  const out = await make().resolve({ targets, selectionMode: 'multiple', scopeMode: 'specified', recordIds: ['recOld1', 'recNew2'], matchTarget: '关联采购', sourceValue: [{ type: 1, value: [{ text: 'recBatch' }] }] });
  assert.equal(out.count, 2);
  const empty = await make().resolve({ targets, selectionMode: 'multiple', matchTarget: '关联采购' });
  assert.equal(empty.count, 0, '空匹配值不能退化成匹配所有');
});
test('displayField 缺省/取不到时回落 record_id；空 sourceValue 不能退化成匹配所有', async () => {
  const out = await make().resolve({ targets, selectionMode: 'multiple', scopeMode: 'all', matchTarget: '关联采购', sourceValue: '' });
  assert.equal(out.count, 0);
  const plain = await make().resolve({ targets, selectionMode: 'multiple', scopeMode: 'specified', recordIds: ['recNew1'] });
  assert.equal(plain.results[0].display, 'recNew1');
});
test('表和 recordIds 归一化；参数错误给 400', async () => {
  const out = await make().resolve({ targets: ['tblOld,tblNew'], selectionMode: 'multiple', scopeMode: 'specified', recordIds: 'recNew2' });
  assert.equal(out.count, 1);
  await assert.rejects(() => make().resolve({ targets: [], selectionMode: 'multiple' }), /选择 1–20/);
  await assert.rejects(() => make().resolve({ targets, selectionMode: 'both' }), /single/);
  await assert.rejects(() => make().resolve({ targets, selectionMode: 'multiple', scopeMode: 'specified' }), /至少一个/);
});
test('按表 30 秒缓存：同一表只读一次，过期后重读', async () => {
  let clock = 1000; let reads = 0;
  const svc = createFieldShortcutResolver({ gateway: {}, now: () => clock, cacheTtlMs: 30000, listRecords: async () => { reads += 1; return records.tblOld; } });
  await svc.resolve({ targets: [{ id: 'tblOld' }], selectionMode: 'multiple', scopeMode: 'all' });
  await svc.resolve({ targets: [{ id: 'tblOld' }], selectionMode: 'multiple', scopeMode: 'all' });
  assert.equal(reads, 1);
  clock += 30001;
  await svc.resolve({ targets: [{ id: 'tblOld' }], selectionMode: 'multiple', scopeMode: 'all' });
  assert.equal(reads, 2);
});

test('路由：无 token 401，错误 token 401，Bearer 正确后返回结果', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/field-shortcuts', createFieldShortcutResolverRouter({ token: 'secret-token', resolver: { resolve: async (body) => ({ count: 1, total: 1, truncated: false, results: [{ recordId: body.selectionMode }] }) } }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  server.keepAliveTimeout = 1;
  const url = 'http://127.0.0.1:' + server.address().port + '/api/field-shortcuts/multi-table-link/resolve';
  try {
    const noToken = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(noToken.status, 401);
    const wrong = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nope' }, body: '{}' });
    assert.equal(wrong.status, 401);
    const ok = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer secret-token' }, body: JSON.stringify({ selectionMode: 'multiple' }) });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.success, true);
    assert.equal(body.results[0].recordId, 'multiple');
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
