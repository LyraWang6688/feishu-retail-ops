'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createAccessoryPurchaseRouter } = require('../src/routes/workbench/accessoryPurchase');

const listen = (app) => new Promise((resolve) => {
  const server = app.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  server.keepAliveTimeout = 1;
});

test('配品验收路由：只受理，返回 202 + 统一 toast 落点，后台再写', async () => {
  let scheduled = null;
  let accepted = null;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.requestId = 'req_accept'; req.workbenchUser = { open_id: 'ou1' }; next(); });
  app.use(createAccessoryPurchaseRouter({
    options: {
      accessoryPurchaseService: {
        async acceptLines(input) { accepted = input; return { ok: true, completed: true, batchNo: input.batchNo }; },
      },
      accessoryPurchaseBackground: {
        scheduleCustomRest(input) { scheduled = input; return Promise.resolve({ ok: true }); },
      },
      asyncJobs: { jobIdFor() { return 'purchase_acceptance_job_1'; } },
    },
  }));
  const { server, port } = await listen(app);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/accept`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ batchNo: 'B-1', submitKey: 'accept:k1', detailIds: ['D-01'], amount: 99, expressFee: 12, documents: [{ fileToken: 't1', fileName: 'a.png' }] }),
    });
    assert.equal(res.status, 202);
    const body = await res.json();
    assert.equal(body.accepted, true);
    assert.equal(body.job_id, 'purchase_acceptance_job_1');
    assert.match(body.redirect_url, /^\/workbench\/\?toast=/);
    assert.equal(scheduled.chain, 'accept');
    await scheduled.run();
    assert.equal(accepted.openId, 'ou1');
    assert.deepEqual(accepted.detailIds, ['D-01']);
    assert.equal(accepted.counterpartyDocuments[0].fileToken, 't1');
    assert.equal(accepted.expressFee, 12, '快递费整数原样交给验收服务');
  } finally { server.close(); }
});

test('配品验收路由：快递费不是整数 ⇒ 400，不排后台', async () => {
  let scheduled = false;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.requestId = 'req_accept'; req.workbenchUser = { open_id: 'ou1' }; next(); });
  app.use(createAccessoryPurchaseRouter({
    options: {
      accessoryPurchaseService: { async acceptLines() { throw new Error('不该调用'); } },
      accessoryPurchaseBackground: { scheduleCustomRest() { scheduled = true; } },
      asyncJobs: { jobIdFor() { return 'purchase_acceptance_job_1'; } },
    },
  }));
  const { server, port } = await listen(app);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/accept`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ batchNo: 'B-1', detailIds: ['D-01'], amount: 99, expressFee: '1.5' }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, '快递费只收整数（可以留空）');
    assert.equal(scheduled, false);
  } finally { server.close(); }
});
