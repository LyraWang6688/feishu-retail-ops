'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createWorkbenchPurchaseRoutes } = require('../src/routes/workbench/purchase');

const withServer = async (service, run) => {
  const app = express();
  app.use((req, res, next) => { req.workbenchUser = { open_id: 'ou_route_user' }; req.requestId = 'chat_image_route_test'; next(); });
  app.use('/api/workbench', createWorkbenchPurchaseRoutes({ options: { gateway: {}, acceptanceChatImages: service } }));
  const server = await new Promise((resolve) => { const i = app.listen(0, '127.0.0.1', () => resolve(i)); });
  server.keepAliveTimeout = 1;
  try { await run(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise((resolve) => server.close(resolve)); }
};

test('路线：GET chat-images 把 openId 和 chatId 交给服务，返回最近图片列表', async () => {
  const calls = [];
  const service = {
    listRecentImages: async (args) => { calls.push(args); return { ok: true, images: [{ messageId: 'om_1', fileKey: 'img_1', createTime: 1 }] }; },
  };
  await withServer(service, async (base) => {
    const res = await fetch(`${base}/api/workbench/purchase/arrivals/chat-images?chatId=oc_test`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.deepEqual(body.images, [{ messageId: 'om_1', fileKey: 'img_1', createTime: 1 }]);
    assert.deepEqual(calls[0], { openId: 'ou_route_user', chatId: 'oc_test' });
  });
});

test('路线：chat-images 服务说没授权 ⇒ 401 + auth_required，前端才知道要重新授权', async () => {
  const service = { listRecentImages: async () => ({ ok: false, reason: 'auth_required', message: '需要重新授权' }) };
  await withServer(service, async (base) => {
    const res = await fetch(`${base}/api/workbench/purchase/arrivals/chat-images?chatId=oc_test`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.auth_required, true);
    assert.equal(body.reason, 'auth_required');
  });
});

test('路线：chat-image 返回图片二进制与 Content-Type；参数透传', async () => {
  const calls = [];
  const service = { getImage: async (args) => { calls.push(args); return { ok: true, buffer: Buffer.from([1,2,3]), contentType: 'image/jpeg' }; } };
  await withServer(service, async (base) => {
    const res = await fetch(`${base}/api/workbench/purchase/arrivals/chat-image?messageId=om_1&fileKey=img_1`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [1,2,3]);
    assert.deepEqual(calls[0], { openId: 'ou_route_user', messageId: 'om_1', fileKey: 'img_1' });
  });
});
