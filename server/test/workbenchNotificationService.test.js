'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createWorkbenchNotificationService } = require('../src/services/workbenchNotificationService');

const tempService = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-'));
  const file = path.join(dir, 'notifications.json');
  return { service: createWorkbenchNotificationService({ file }), dir };
};

test('AC-WN-1 普通用户只看自己的通知；超级管理员看全部', () => {
  const { service, dir } = tempService();
  service.add({ title: 'a', text: '1', toOpenId: 'u1' });
  service.add({ title: 'b', text: '2', toOpenId: 'u2' });
  service.add({ title: 'sys', text: '3', toOpenId: '' });
  assert.deepEqual(service.listFor({ openId: 'u1' }).map((x) => x.title), ['a']);
  assert.deepEqual(service.listFor({ openId: 'u2' }).map((x) => x.title), ['b']);
  assert.deepEqual(service.listFor({ isSuperAdmin: true }).map((x) => x.title), ['sys', 'b', 'a']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-WN-2 标记已读只动自己的；未读数随之变化', () => {
  const { service, dir } = tempService();
  service.add({ title: 'a', text: '1', toOpenId: 'u1' });
  service.add({ title: 'b', text: '2', toOpenId: 'u1' });
  assert.equal(service.unreadCount({ openId: 'u1' }), 2);
  assert.equal(service.markRead({ openId: 'u2', all: true }), 0);
  assert.equal(service.markRead({ openId: 'u1', all: true }), 2);
  assert.equal(service.unreadCount({ openId: 'u1' }), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-WN-3 超过上限淘汰最旧', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-'));
  const service = createWorkbenchNotificationService({ file: path.join(dir, 'n.json'), maxEntries: 2 });
  service.add({ title: '1', text: '', toOpenId: 'u' });
  service.add({ title: '2', text: '', toOpenId: 'u' });
  service.add({ title: '3', text: '', toOpenId: 'u' });
  assert.deepEqual(service.listFor({ openId: 'u' }).map((x) => x.title), ['3', '2']);
  fs.rmSync(dir, { recursive: true, force: true });
});