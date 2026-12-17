'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkbenchNotificationService } = require('../src/services/workbenchNotificationService');
const { createWorkbenchNotificationRoutes } = require('../src/routes/workbench/notifications');
const { WORKBENCH_NOTIFICATIONS } = require('../src/config/workbenchNotifications');

const withServer = async ({ user, roles, service }, run) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.workbenchUser = user; req.requestId = 'clear_route_test'; next(); });
  app.use('/api/workbench/notifications', createWorkbenchNotificationRoutes({
    inbox: service,
    staffDirectory: { findActor: async () => ({ roleNames: roles || [] }) },
  }));
  const server = await new Promise((resolve) => { const i = app.listen(0, '127.0.0.1', () => resolve(i)); });
  server.keepAliveTimeout = 1;
  try { await run('http://127.0.0.1:' + server.address().port); } finally { await new Promise((resolve) => server.close(resolve)); }
};

const tempService = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-clear-route-'));
  return { dir, service: createWorkbenchNotificationService({ file: path.join(dir, 'notifications.json') }) };
};

test('POST /api/workbench/notifications/clear：普通用户只清自己的通知', async () => {
  const { dir, service } = tempService();
  service.add({ title: 'mine', text: '', toOpenId: 'u1' });
  service.add({ title: 'other', text: '', toOpenId: 'u2' });
  try {
    await withServer({ user: { open_id: 'u1', name: '' }, roles: [], service }, async (base) => {
      const res = await fetch(base + '/api/workbench/notifications/clear', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ all: true }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { success: true, cleared: 1 });
    });
    assert.equal(service.listFor({ openId: 'u1' }).length, 0);
    assert.equal(service.listFor({ openId: 'u2' }).length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('POST /api/workbench/notifications/clear：超级管理员清空当前可见的全部通知', async () => {
  const { dir, service } = tempService();
  service.add({ title: 'a', text: '', toOpenId: 'u1' });
  service.add({ title: 'b', text: '', toOpenId: 'u2' });
  try {
    await withServer({ user: { open_id: 'ou_admin', name: '王颖' }, roles: [WORKBENCH_NOTIFICATIONS.superAdminRoleName], service }, async (base) => {
      const res = await fetch(base + '/api/workbench/notifications/clear', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ all: true }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { success: true, cleared: 2 });
    });
    assert.equal(service.listFor({ isSuperAdmin: true }).length, 0);
    assert.equal(service.listFor({ openId: 'u1' }).length, 0);
    assert.equal(service.listFor({ openId: 'u2' }).length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('消息通知 UI：顶部 🧹 按钮 → confirm → POST clear（all:true）→ 清空并 toast', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/workbench/features/domains/notifications.js'), 'utf8');
  const cfg = fs.readFileSync(path.join(__dirname, '../public/workbench/config/notifications.js'), 'utf8');
  for (const needle of ['data-wn-clear-all', '🧹', 'wn-head-actions', 'window.confirm', 'clearConfirm', "/api/workbench/notifications/clear", 'all: true', 'clearSuccess', 'clearFailed']) {
    assert.ok(src.includes(needle), '通知 UI 缺少：' + needle);
  }
  for (const needle of ['clearAll', 'clearConfirm', 'clearSuccess', 'clearFailed']) assert.ok(cfg.includes(needle));
});
