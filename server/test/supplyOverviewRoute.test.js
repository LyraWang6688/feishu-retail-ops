'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

process.env.LARK_AGENT_APP_ID = process.env.LARK_AGENT_APP_ID || 'cli_supply_overview_test';
process.env.LARK_AGENT_APP_SECRET = process.env.LARK_AGENT_APP_SECRET || 'supply_overview_test_secret';
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'app_supply_overview_test';
const { createWorkbenchPurchaseRoutes } = require('../src/routes/workbench/purchase');

const listen = (app) => new Promise((resolve) => {
  const server = app.listen(0, '127.0.0.1', () => {
    server.keepAliveTimeout = 1;
    resolve({ server, port: server.address().port });
  });
});

test('AC-SO-API 供应总览只读接口：原样返回 service 聚合结果', async () => {
  const calls = [];
  const payload = {
    asOf: '2026-12-05T03:00:00.000Z',
    range: { granularity: 'month', from: '2026-11-01', to: '2026-12-04', days: 34 },
    buckets: [],
    totals: { purchase: { gross: { amount: 1, qty: 1 }, return: { amount: 0, qty: 0 }, net: { amount: 1, qty: 1 } } },
    suppliers: [],
    refunds: { amount: 0, count: 0 },
    reconciliation: { ok: true, rows: [] },
    missing: {},
  };
  const app = express();
  app.use(createWorkbenchPurchaseRoutes({
    options: {
      supplyOverview: {
        getOverview: async (params) => { calls.push(params); return payload; },
      },
    },
  }));
  const { server, port } = await listen(app);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/purchase/supply-overview?granularity=month&from=2026-11-01&to=2026-12-04`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.deepEqual(body.range, payload.range);
    assert.deepEqual(body.totals, payload.totals);
    assert.deepEqual(calls[0], { granularity: 'month', from: '2026-11-01', to: '2026-12-04' });
  } finally { server.close(); }
});

test('AC-SO-API-b 区间不合法 ⇒ 400（不是 502）', async () => {
  const app = express();
  app.use(createWorkbenchPurchaseRoutes({
    options: {
      supplyOverview: {
        getOverview: async () => { throw Object.assign(new Error('日期范围不合法'), { statusCode: 400 }); },
      },
    },
  }));
  const { server, port } = await listen(app);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/purchase/supply-overview?granularity=month&from=2026-12-31&to=2026-12-01`);
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.success, false);
    assert.equal(body.error, 'invalid_range');
  } finally { server.close(); }
});
