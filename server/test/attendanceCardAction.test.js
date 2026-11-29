'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAttendanceCardActionService } = require('../src/services/attendanceCardActionService');
const { rememberReminderCard, reminderCardOf, forgetReminderCard } = require('../src/services/attendanceReminderCardStore');
const { todayKey, todayStart, yesterdayStart, makeGateway } = require('./support/staffFixtures');

const openRow = (staffRecordId, openId, dateStart) => ({
  record_id: 'att_open',
  fields: {
    姓名: [{ record_ids: [staffRecordId] }],
    考勤人: [{ id: openId }],
    出勤日: dateStart,
    开始时间: dateStart + 60000,
  },
});

const makeNotifier = () => {
  const updates = [];
  return {
    updates,
    update: async (event, cardId, data) => { updates.push({ event, cardId, data }); return { ok: true }; },
  };
};

test('卡片「下班」：本人今天有进行中记录 → 写 endAt + 更新同一张卡', async () => {
  const gateway = makeGateway();
  gateway.attendance.push(openRow('staff_emp', 'ou_emp', todayStart()));
  const baseUpdate = gateway.update;
  gateway.update = async (key, id, fields) => {
    const result = await baseUpdate(key, id, fields);
    if (key === 'attendance') {
      const row = gateway.attendance.find((item) => item.record_id === id);
      if (row) { row.fields['结束时间'] = fields.endAt; row.fields['工时'] = fields.hours; }
    }
    return result;
  };
  const notifications = makeNotifier();
  rememberReminderCard({ openId: 'ou_emp', date: todayKey(), cardId: 'card_1' });
  const service = createAttendanceCardActionService({ gateway, notifications });

  const result = await service.handle({ openId: 'ou_emp' });
  assert.equal(result.ok, true);
  assert.equal(result.toast.type, 'success');
  assert.match(result.toast.content, /已下班/);
  assert.equal(gateway.calls.update.length, 1);
  assert.ok(gateway.calls.update[0].fields.endAt > 0);
  assert.ok(gateway.calls.update[0].fields.hours > 0);
  assert.equal(notifications.updates.length, 1);
  assert.equal(notifications.updates[0].cardId, 'card_1');
  assert.match(JSON.stringify(notifications.updates[0].data.card), /已下班/);
  assert.equal(reminderCardOf({ openId: 'ou_emp', date: todayKey() }), '', '更新成功后释放卡片映射');

  const again = await service.handle({ openId: 'ou_emp' });
  assert.equal(again.ok, false);
  assert.match(again.toast.content, /还没有上班记录|更早的未下班记录/);
  assert.equal(notifications.updates.length, 1, '重复点击不再更新卡片');
  forgetReminderCard({ openId: 'ou_emp', date: todayKey() });
});

test('卡片「下班」：不在花名册 / 未勾考勤 / 没有记录 / 只有昨天旧记录', async () => {
  const gateway = makeGateway();
  const notifications = makeNotifier();
  const service = createAttendanceCardActionService({ gateway, notifications });

  const missing = await service.handle({ openId: 'ou_missing' });
  assert.equal(missing.ok, false);
  assert.equal(missing.toast.type, 'error');

  const noAttend = await service.handle({ openId: 'ou_noatt' });
  assert.equal(noAttend.ok, false);
  assert.match(noAttend.toast.content, /未开启考勤/);

  const forwarded = await service.handle({ openId: 'ou_emp', staffRecordId: 'staff_admin' });
  assert.equal(forwarded.ok, false);
  assert.match(forwarded.toast.content, /不是你的/);

  const empty = await service.handle({ openId: 'ou_emp' });
  assert.equal(empty.ok, false);
  assert.match(empty.toast.content, /还没有上班记录/);

  gateway.attendance.push(openRow('staff_emp', 'ou_emp', yesterdayStart()));
  const old = await service.handle({ openId: 'ou_emp' });
  assert.equal(old.ok, false);
  assert.match(old.toast.content, /更早的未下班记录/);
  assert.equal(notifications.updates.length, 0);
});

test('提醒卡片映射：记住 / 取到 / 忘记', () => {
  rememberReminderCard({ openId: 'ou_map', date: todayKey(), cardId: 'card_map' });
  assert.equal(reminderCardOf({ openId: 'ou_map', date: todayKey() }), 'card_map');
  forgetReminderCard({ openId: 'ou_map', date: todayKey() });
  assert.equal(reminderCardOf({ openId: 'ou_map', date: todayKey() }), '');
});
