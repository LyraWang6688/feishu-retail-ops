'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createWorkbenchReturnWorkspaceRouter } = require('../src/routes/workbenchReturnWorkspace');

const makeApp = (service) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.workbenchUser = { open_id: 'ou_a' }; next(); });
  app.use('/api/workbench/purchase/returns', createWorkbenchReturnWorkspaceRouter({ options: { returnWorkspaceService: service } }));
  return app;
};
const listen = (app) => new Promise((resolve) => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); });

test('退货工作台 API：读草稿 / 加货 / 删货 / 提交', async () => {
  const calls = [];
  const service = {
    async getDraft(openId) { calls.push(['draft', openId]); return { items: [], totalQuantity: 0, totalAmountCents: 0 }; },
    async addItem(openId, body) { calls.push(['add', openId, body]); return { items: [{ productRecordId: body.productRecordId }], totalQuantity: 1, totalAmountCents: 100 }; },
    async removeItem(openId, id) { calls.push(['remove', openId, id]); return { items: [] }; },
    async clear(openId) { calls.push(['clear', openId]); return { items: [] }; },
    async submit(openId, body) { calls.push(['submit', openId, body]); return { ok: true, batches: [] }; },
  };
  const server = await listen(makeApp(service));
  server.keepAliveTimeout = 1;
  const base = `http://127.0.0.1:${server.address().port}/api/workbench/purchase/returns`;
  try {
    assert.equal((await (await fetch(`${base}/draft`)).json()).success, true);
    assert.equal((await (await fetch(`${base}/items`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productRecordId: 'p1' }) })).json()).items.length, 1);
    assert.equal((await (await fetch(`${base}/items/p1`, { method: 'DELETE' })).json()).items.length, 0);
    assert.equal((await (await fetch(`${base}/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ submitKey: 'k1' }) })).json()).success, true);
    assert.deepEqual(calls.map((call) => call[0]), ['draft', 'add', 'remove', 'submit']);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
