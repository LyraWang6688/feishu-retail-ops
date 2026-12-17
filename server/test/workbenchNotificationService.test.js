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
test('AC-WN-4 按姓名归属（登录 open_id 与写入时名空间不同也能看到）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-'));
  const file = path.join(dir, 'n.json');
  const service = createWorkbenchNotificationService({ file });
  service.add({ title: 'mine', text: '', toOpenId: 'ou_other_space', toName: '赵瑞玲' });
  service.add({ title: 'other', text: '', toOpenId: 'ou_x', toName: '王奥' });
  assert.deepEqual(service.listFor({ openId: 'ou_login_space', name: '赵瑞玲' }).map((x) => x.title), ['mine']);
  assert.equal(service.markRead({ openId: 'ou_login_space', name: '赵瑞玲', all: true }), 1);
  assert.equal(service.unreadCount({ openId: 'ou_login_space', name: '赵瑞玲' }), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-WN-5 同一批次只有一条通知：修改单换图并标注，不新增', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-'));
  const service = createWorkbenchNotificationService({ file: path.join(dir, 'n.json') });
  const png = Buffer.from('png');
  const first = service.upsertBatchImages({ batchNo: 'B1', images: [{ name: 'A-采购单.png', buffer: png }], title: '采购申请', toOpenId: 'u1' });
  const second = service.upsertBatchImages({ batchNo: 'B1', images: [{ name: 'A-采购单.png', buffer: png }], title: '采购修改', note: '已修改', toOpenId: 'u1' });
  assert.equal(first.id, second.id);
  const rows = service.listFor({ openId: 'u1' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, '采购修改');
  assert.equal(rows[0].updateNote, '已修改');
  assert.equal(rows[0].images.length, 1);
  assert.ok(fs.existsSync(path.join(service.imageDirOf(rows[0].id), rows[0].images[0].file)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-WN-6 图片超过保留期自动删；通知文字保留', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-'));
  let clock = Date.now();
  const service = createWorkbenchNotificationService({ file: path.join(dir, 'n.json'), now: () => clock, imageRetentionDays: 1 });
  const item = service.upsertBatchImages({ batchNo: 'B1', images: [{ name: 'A.png', buffer: Buffer.from('png') }], title: '采购申请', toOpenId: 'u1' });
  assert.equal(service.listFor({ openId: 'u1' })[0].images.length, 1);
  clock += 2 * 24 * 60 * 60 * 1000;
  const rows = service.listFor({ openId: 'u1' });
  assert.equal(rows.length, 1, '通知文字保留');
  assert.equal(rows[0].images.length, 0, '图片过期删除');
  assert.equal(fs.existsSync(service.imageDirOf(item.id)), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('同一批次通知可追加验收单图（保留采购单图）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-'));
  const service = createWorkbenchNotificationService({ file: path.join(dir, 'n.json') });
  const item = service.upsertBatchImages({ batchNo: 'B1', images: [{ name: 'A-采购单.png', buffer: Buffer.from('p') }], title: '采购申请', toOpenId: 'u1' });
  const after = service.appendBatchImage({ batchNo: 'B1', name: 'A-验收单.png', buffer: Buffer.from('a'), note: '已验收' });
  assert.equal(after.id, item.id);
  assert.deepEqual(after.images.map((i) => i.name), ['A-采购单.png', 'A-验收单.png']);
  assert.equal(after.updateNote, '已验收');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('追加验收单时把通知接收人改成本次验收人（openId 与姓名一起换）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-'));
  const service = createWorkbenchNotificationService({ file: path.join(dir, 'n.json') });
  service.upsertBatchImages({
    batchNo: 'B1', images: [{ name: 'A-采购单.png', buffer: Buffer.from('p') }],
    title: '采购申请', toOpenId: 'ou_requester', toName: '赵瑞玲',
  });
  service.appendBatchImage({
    batchNo: 'B1', name: 'A-验收单.png', buffer: Buffer.from('a'), note: '已验收',
    toOpenId: 'ou_acceptor', toName: '邯美皮鞋2号',
  });
  assert.equal(service.listFor({ openId: 'ou_requester' }).length, 0, '原录单人不能再看到');
  const rows = service.listFor({ openId: 'ou_acceptor' });
  assert.equal(rows.length, 1, '本次验收人看到通知');
  assert.equal(rows[0].toName, '邯美皮鞋2号');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('超管全部已读：能把自己可见的所有通知标为已读，unreadCount 归 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-'));
  const service = createWorkbenchNotificationService({ file: path.join(dir, 'n.json') });
  service.add({ level: 'info', title: 'A', text: 'a', toOpenId: 'u1', toName: '甲' });
  service.add({ level: 'info', title: 'B', text: 'b', toOpenId: 'u2', toName: '乙' });
  const before = service.unreadCount({ openId: 'ou_admin', name: '王颖', isSuperAdmin: true });
  assert.equal(before, 2);
  const changed = service.markRead({ openId: 'ou_admin', name: '王颖', all: true, isSuperAdmin: true });
  assert.equal(changed, 2);
  assert.equal(service.unreadCount({ openId: 'ou_admin', name: '王颖', isSuperAdmin: true }), 0);
  const rows = service.listFor({ openId: 'ou_admin', name: '王颖', isSuperAdmin: true });
  assert.ok(rows.every((r) => r.readBy.includes('ou_admin')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-WN-7 手动清空：普通用户只清自己的通知和图片目录，未读归零', () => {
  const { service, dir } = tempService();
  const mine = service.upsertBatchImages({
    batchNo: 'B1', images: [{ name: 'A.png', buffer: Buffer.from('png') }], title: 'mine', toOpenId: 'u1',
  });
  service.add({ title: 'other', text: '', toOpenId: 'u2' });
  service.add({ title: 'mine2', text: '', toOpenId: 'u1' });
  assert.equal(fs.existsSync(service.imageDirOf(mine.id)), true);
  assert.equal(service.clear({ openId: 'u1', all: true }), 2);
  assert.equal(service.listFor({ openId: 'u1' }).length, 0);
  assert.equal(service.unreadCount({ openId: 'u1' }), 0);
  assert.equal(service.getById(mine.id), null);
  assert.equal(fs.existsSync(service.imageDirOf(mine.id)), false, '对应图片目录一起删');
  assert.deepEqual(service.listFor({ openId: 'u2' }).map((x) => x.title), ['other'], '别人的通知不能动');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-WN-8 超管清空全部：当前可见的（包括别人的）一并真实删除', () => {
  const { service, dir } = tempService();
  const a = service.upsertBatchImages({
    batchNo: 'B1', images: [{ name: 'A.png', buffer: Buffer.from('png') }], title: 'a', toOpenId: 'u1',
  });
  service.add({ title: 'b', text: '', toOpenId: 'u2' });
  assert.equal(service.clear({ openId: 'ou_admin', name: '王颖', all: true, isSuperAdmin: true }), 2);
  assert.equal(service.listFor({ openId: 'ou_admin', name: '王颖', isSuperAdmin: true }).length, 0);
  assert.equal(service.listFor({ openId: 'u1' }).length, 0);
  assert.equal(service.listFor({ openId: 'u2' }).length, 0);
  assert.equal(fs.existsSync(service.imageDirOf(a.id)), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-WN-9 清除要显式 all 或 ids：空请求不清空；ids 只清命中的', () => {
  const { service, dir } = tempService();
  const a = service.add({ title: 'a', text: '', toOpenId: 'u1' });
  const b = service.add({ title: 'b', text: '', toOpenId: 'u1' });
  assert.equal(service.clear({ openId: 'u1' }), 0, '不给 ids、all=false 时不能隐式清空');
  assert.equal(service.listFor({ openId: 'u1' }).length, 2);
  assert.equal(service.clear({ openId: 'u1', ids: ['not-a-real-id'] }), 0);
  assert.equal(service.clear({ openId: 'u1', ids: [String(a.id)] }), 1);
  assert.deepEqual(service.listFor({ openId: 'u1' }).map((x) => x.id), [b.id]);
  assert.equal(service.clear({ all: true }), 0, '没有身份时不能清空');
  fs.rmSync(dir, { recursive: true, force: true });
});
