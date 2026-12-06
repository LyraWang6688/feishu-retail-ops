'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createAccessoryPurchaseRouter } = require('../src/routes/workbench/accessoryPurchase');

const listen = (app) => new Promise((resolve) => {
  const server = app.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  server.keepAliveTimeout = 1;
});

test('配品采购路由：只受理，返回 202 + 统一 toast 落点，后台再写', async () => {
  let scheduled = null;
  let created = null;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.requestId = 'req_accessory'; req.workbenchUser = { open_id: 'ou1' }; next(); });
  app.use(createAccessoryPurchaseRouter({
    options: {
      accessoryPurchaseService: {
        async createReport(input) { created = input; return { ok: true, batchNo: '王丰收-20261206-0001', lineCount: 1 }; },
      },
      accessoryPurchaseBackground: {
        scheduleCustomRest(input) { scheduled = input; return Promise.resolve({ ok: true }); },
      },
      asyncJobs: { jobIdFor() { return 'accessory_purchase_job_1'; } },
    },
  }));
  const { server, port } = await listen(app);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/reports`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ supplierId: 'sup1', submitKey: 'k1', lines: [{ accessoryId: 'a1', quantity: '3包' }] }),
    });
    assert.equal(res.status, 202);
    const body = await res.json();
    assert.equal(body.accepted, true);
    assert.equal(body.job_id, 'accessory_purchase_job_1');
    assert.match(body.redirect_url, /^\/workbench\/\?toast=/);
    assert.equal(scheduled.chain, 'accessory_purchase');
    assert.equal(scheduled.submitKey, 'k1');
    await scheduled.run();
    assert.equal(created.openId, 'ou1');
    assert.equal(created.submitKey, 'k1');
    assert.equal(created.lines[0].quantity, '3包');
  } finally { server.close(); }
});
