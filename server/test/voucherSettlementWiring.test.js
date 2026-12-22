'use strict';

/**
 * 团购券结算 · 通知接线。
 * 2026-12-14 群发已删；2026-12-22 private 私发与飞书发送分支也删，通知只剩工作台 inbox。
 * 判据：notificationService 不再创建飞书客户端；默认工厂是 inbox-only notificationService。
 */

/**
 * 团购券结算 · 通知接线（2026-11-14 审计修复）。
 *
 * 真实缺口：app.js 里 `createNotificationService()` 不传 client ⇒ 发 Card 时
 * 拿不到 `client.cardkit`，结算通知**必失败**（而且只 warn，运营群收不到）。
 * 判据：必须用 `createDefaultNotificationService()`（内部 `createDefaultClient()`）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const notificationSource = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'services', 'notificationService.js'), 'utf8',
);

test('AC-VWA-1 团购券结算不再接群通知（chat_id 发群接线已删除）', () => {
  assert.doesNotMatch(appSource, /voucherNotifications/);
  assert.doesNotMatch(appSource, /sendText: async \(chatId, text\)/);
});

test('AC-VWA-2 通知只剩 inbox 写入：不再创建飞书客户端 / CardKit 发送分支', () => {
  assert.doesNotMatch(notificationSource, /createDefaultClient|sendNotificationCard|sendTextMessage|cardkit/, '飞书发送路径已删除');
  assert.match(notificationSource, /const createDefaultNotificationService = \(\) => createNotificationService\(\)/,
    '默认工厂仍存在，但只是 inbox-only notificationService');
});
