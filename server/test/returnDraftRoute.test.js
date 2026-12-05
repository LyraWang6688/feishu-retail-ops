'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { installScanPageReturnDraftRoutes } = require('../src/routes/scanPage/returnDraft');

const makeApp = (overrides = {}) => {
  const calls = [];
  const app = express();
  app.use(express.json());
  const router = express.Router();
  installScanPageReturnDraftRoutes({
    router,
    ctx: {
      config: { route: { recordPath: '/:recordId' }, returnForm: { draftVersion: 1 } },
      sessionIdOf: () => 'sess_a',
      writeReturnDraft: async (sessionId, draft) => { calls.push(['save', sessionId, draft]); return { saved_at: '2026-12-05T09:00:00.000Z' }; },
      clearReturnDraft: async (sessionId) => { calls.push(['clear', sessionId]); },
      logInfo: () => {}, logWarn: () => {},
      ...overrides,
    },
  });
  app.use('/r', router);
  return { app, calls };
};

const listen = (app) => new Promise((resolve) => {
  const server = app.listen(0, '127.0.0.1', () => {
    server.keepAliveTimeout = 1;
    resolve({ server, port: server.address().port });
  });
});

test('退货草稿接口：合法数量/金额写当前会话', async () => {
  const { app, calls } = makeApp();
  const { server, port } = await listen(app);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/r/rec_a/return-draft`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, product_record_id: 'rec_a', entries: [{ size: 39, quantity: 2 }], amount_cents: 10000, amount_source: 'auto', return_reason: '尺码不合' }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).success, true);
    assert.equal(calls[0][0], 'save');
    assert.equal(calls[0][1], 'sess_a');
    assert.deepEqual(calls[0][2].entries, [{ size: 39, quantity: 2 }]);
    assert.equal(calls[0][2].amount_source, 'auto');
    assert.equal(calls[0][2].return_reason, '尺码不合');
  } finally { server.close(); }
});

test('退货草稿接口：非法数量 / 版本 ⇒ 400，不写会话', async () => {
  const { app, calls } = makeApp();
  const { server, port } = await listen(app);
  try {
    for (const body of [
      { version: 1, product_record_id: 'rec_a', entries: [{ size: 39, quantity: 0 }] },
      { version: 1, product_record_id: 'rec_a', entries: [{ size: 39, quantity: 2 }], amount_cents: -1 },
      { version: 1, product_record_id: 'rec_a', entries: [{ size: 39, quantity: 2 }], return_reason: 'x'.repeat(201) },
      { version: 1, product_record_id: 'rec_a', entries: [{ size: 39, quantity: 2 }], amount_source: 'bad' },
      { version: 0, product_record_id: 'rec_a', entries: [{ size: 39, quantity: 2 }] },
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}/r/rec_a/return-draft`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(response.status, 400);
    }
    assert.equal(calls.length, 0);
  } finally { server.close(); }
});

test('退货草稿接口：空条目 ⇒ 清空当前会话草稿', async () => {
  const { app, calls } = makeApp({
    writeReturnDraft: async () => null,
  });
  const { server, port } = await listen(app);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/r/rec_a/return-draft`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, product_record_id: 'rec_a', entries: [], amount_cents: null }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).cleared, true);
    assert.deepEqual(calls, [['clear', 'sess_a']]);
  } finally { server.close(); }
});
