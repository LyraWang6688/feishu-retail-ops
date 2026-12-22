'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { NOTIFICATION_TARGETS, NOTIFICATION_EVENTS, resolveNotification } = require('../src/config/notifications');
const { createNotificationService } = require('../src/services/notificationService');

/** 把共享工作台通知服务换成一个只收集 add 的桩（库存在真实文件，不能碰）。 */
const withInbox = async (work) => {
  const wb = require('../src/services/workbenchNotificationService');
  const original = wb.getSharedWorkbenchNotificationService;
  const items = [];
  wb.getSharedWorkbenchNotificationService = () => ({ add: (entry) => { items.push(entry); return entry; } });
  try { await work(items); } finally { wb.getSharedWorkbenchNotificationService = original; }
};

test('通知目标只剩 inbox；全部事件（含两个 alert）都写 inbox，且无单事件开关', () => {
  assert.deepEqual(Object.keys(NOTIFICATION_TARGETS), ['inbox']);
  assert.equal(NOTIFICATION_TARGETS.private, undefined, 'private 目标已删除');
  for (const [name, definition] of Object.entries(NOTIFICATION_EVENTS)) {
    assert.equal(definition.target, 'inbox', `${name} 只能写工作台通知`);
    assert.equal(definition.enabled, undefined, `${name} 不许有事件级 enabled 开关`);
    assert.equal(definition.masterEnv, undefined, `${name} 不许有事件级总开关字段`);
  }
  assert.equal(NOTIFICATION_EVENTS.observability_alert.inboxLevel, 'error');
  assert.equal(NOTIFICATION_EVENTS.lark_event_heartbeat.target, 'inbox');
});

test('resolveNotification：全部已知事件走 inbox；不再读 private 环境变量；未知事件 skipped', () => {
  const privateEnv = { NOTIFY_PRIVATE_OPEN_ID: 'ou_owner', OBSERVABILITY_ALERTS_OPEN_ID: 'ou_owner' };
  for (const event of ['observability_alert', 'lark_event_heartbeat', 'voucher_settlement', 'async_job_failed']) {
    const r = resolveNotification(event, privateEnv);
    assert.equal(r.enabled, true, event);
    assert.equal(r.reason, 'ok', event);
    assert.equal(r.target, 'inbox', event);
    assert.equal(r.receiveIdType, 'inbox', event);
    assert.equal(r.receiveId, '', event);
  }
  const unknown = resolveNotification('nope', privateEnv);
  assert.equal(unknown.reason, 'unknown_event');
  assert.equal(unknown.enabled, false);
});

test('send → inbox：observability_alert 单条 error 级，不经过飞书客户端', async () => {
  await withInbox(async (items) => {
    const service = createNotificationService({ logger: { logInfo() {}, logWarn() {} } });
    const result = await service.send('observability_alert', { lines: ['慢事件：test 11617ms'] });
    assert.equal(result.ok, true);
    assert.equal(result.target, 'inbox');
    assert.equal(result.format, 'text');
    assert.equal(items.length, 1);
    assert.equal(items[0].level, 'error');
    assert.equal(items[0].title, '【观测告警】');
    assert.equal(items[0].text, '慢事件：test 11617ms');
    assert.equal(items[0].toOpenId, '');

    const voucher = await service.send('voucher_settlement', { text: '· 1 笔 · ¥85.40' });
    assert.equal(voucher.ok, true);
    assert.equal(items.length, 2);
    assert.equal(items[1].level, 'info');
    assert.equal(items[1].title, '【团购券已结算】');
    assert.equal(items[1].text, '· 1 笔 · ¥85.40');
  });
});

test('async_job_failed 仍由 asyncJobNotifier 自己写：send 不重复写 inbox；未知事件不写', async () => {
  await withInbox(async (items) => {
    const service = createNotificationService({ logger: { logInfo() {}, logWarn() {} } });
    const asyncResult = await service.send('async_job_failed', { lines: ['由 notifier 自己写'] });
    assert.equal(asyncResult.ok, true);
    assert.equal(items.length, 0);
    const unknown = await service.send('no_such_event', { lines: ['x'] });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.reason, 'unknown_event');
    assert.equal(items.length, 0);
  });
});

test('alertNotifier 只写一条站内通知（不再 addInbox + service.send 双写）', async () => {
  await withInbox(async (items) => {
    const { createAlertNotifier } = require('../src/services/alertNotifier');
    const notifier = createAlertNotifier({ notificationService: createNotificationService() });
    assert.equal(await notifier({ rule: 'slow', key: 'k', text: '慢事件：test 11617ms' }), true);
    assert.equal(items.length, 1, '一次告警恰好一条站内通知');
    assert.equal(items[0].level, 'error');
    assert.equal(items[0].title, '【观测告警】');
    assert.equal(items[0].text, '慢事件：test 11617ms');
  });
});

test('notificationService 源码里不再有飞书发送/CardKit 客户端分支', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/services/notificationService.js'), 'utf8');
  for (const name of ['sendTextMessage', 'sendNotificationCard', 'updateNotificationCard', 'createDefaultClient', 'cardkit']) {
    assert.equal(src.includes(name), false, `${name} 不应留在 notificationService 中`);
  }
});
