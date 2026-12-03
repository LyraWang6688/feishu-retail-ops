'use strict';

/**
 * ⭐ 2026-12-03：「整批删除」路由判据 —— 同步、如实回（400 = 不能删 / 200 = 已删 / 502 = 系统失败）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { registerProcurementDeleteRoute } = require('../src/routes/workbench/procurementDelete');
const { PROCUREMENT_PAGE } = require('../src/config/procurementPage');

const withServer = async (app, run) => {
  const server = await new Promise((resolve) => { const i = app.listen(0, '127.0.0.1', () => resolve(i)); });
  server.keepAliveTimeout = 1;
  try { return await run(`http://127.0.0.1:${server.address().port}`); } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};

const appWith = (service, { config = PROCUREMENT_PAGE, openId = 'ou_a' } = {}) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.workbenchUser = { open_id: openId, name: '测试' };
    req.requestId = 'req_test';
    next();
  });
  const router = express.Router();
  registerProcurementDeleteRoute({ router, resolveDelete: () => service, logError: () => {}, config });
  app.use('/api/workbench', router);
  return app;
};

const post = (base, body = { batchNo: 'CGD-20261203-0001' }) => fetch(`${base}/api/workbench/procurement/delete`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

test('AC-PDR1 ⭐ 成功 ⇒ 200 + 如实回执（批次号 / 删除明细数 / 人话）', async () => {
  const service = {
    remove: async (input) => {
      assert.equal(input.openId, 'ou_a');
      assert.equal(input.batchNo, 'CGD-20261203-0001');
      return { ok: true, batchNo: input.batchNo, detailCount: 2, message: '已删除采购批次 CGD-20261203-0001' };
    },
  };
  await withServer(appWith(service), async (base) => {
    const res = await post(base);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.batch_no, 'CGD-20261203-0001');
    assert.equal(body.detail_count, 2);
    assert.match(body.message, /已删除/);
  });
});

test('AC-PDR2 🔴 不能删（非本人 / 已验收）⇒ 400 + 人话 + code（不是 5xx、不假成功）', async () => {
  const service = { remove: async () => ({ ok: false, code: 'not_owner', message: '只能删除自己报的采购批次。' }) };
  await withServer(appWith(service), async (base) => {
    const res = await post(base);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'not_owner');
    assert.match(body.error, /只能删除自己报的/);
  });
});

test('AC-PDR3 🔴 写库失败（飞书异常）⇒ 502 + 配置人话（不回显内部字段名）', async () => {
  const service = { remove: async () => { throw new Error('FieldNameNotFound: 幂等键'); } };
  await withServer(appWith(service), async (base) => {
    const res = await post(base);
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.error, PROCUREMENT_PAGE.batchDelete.texts.failed);
    assert.equal(JSON.stringify(body).includes('幂等键'), false, '内部字段名不许回显到页面');
  });
});

test('AC-PDR4 ⭐ 删除功能关掉 ⇒ 端点根本不挂（404）', async () => {
  const config = {
    ...PROCUREMENT_PAGE,
    batchDelete: { ...PROCUREMENT_PAGE.batchDelete, enabled: false },
  };
  const service = { remove: async () => ({ ok: true }) };
  await withServer(appWith(service, { config }), async (base) => {
    const res = await post(base);
    assert.equal(res.status, 404);
  });
});
