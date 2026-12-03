'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { todayKey, todayStart, yesterdayStart, makeGateway, makeApp, withServer } = require('./support/staffFixtures');

const post = (base, path, openId, body) => fetch(base + path, {
  method: 'POST',
  headers: { 'x-test-openid': openId, 'content-type': 'application/json' },
  body: JSON.stringify(body || {}),
});
const patch = (base, path, openId, body) => fetch(base + path, {
  method: 'PATCH',
  headers: { 'x-test-openid': openId, 'content-type': 'application/json' },
  body: JSON.stringify(body || {}),
});
const del = (base, path, openId) => fetch(base + path, {
  method: 'DELETE',
  headers: { 'x-test-openid': openId },
});

test('纯考勤人可代打卡：写被考勤人的记录，考勤人字段写操作人', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/clock-in', 'ou_att_only', { staffRecordId: 'staff_emp' });
    assert.equal(created.status, 201);
    assert.equal(gateway.calls.create.length, 1);
    assert.equal(gateway.calls.create[0].fields.staff[0], 'staff_emp');
    assert.equal(gateway.calls.create[0].fields.staffUser[0].id, 'ou_att_only', '代打卡写操作人');
    assert.equal(gateway.calls.create[0].fields.date, todayStart());
  });
});

test('纯考勤人没有 attendance.write：不能手工新增考勤', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const denied = await post(base, '/staff/attendance', 'ou_att_only', {
      staffRecordId: 'staff_emp', date: '2026-11-25', start: '09:00', end: '18:00',
    });
    assert.equal(denied.status, 403);
    assert.equal(gateway.calls.create.length, 0);
  });
});

test('自定义新增：结束留空 => 只记上班（进行中），不写默认下班时间', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance', 'ou_admin', {
      staffRecordId: 'staff_emp', date: todayKey(), start: '09:00', end: '',
    });
    assert.equal(created.status, 201);
    assert.equal(gateway.calls.create[0].fields.endAt, undefined);
    assert.equal(gateway.calls.create[0].fields.hours, undefined);
  });
});

test('编辑清空结束时间 => 真正改回进行中（endAt/hours 置空）', async () => {
  const gateway = makeGateway();
  gateway.attendance.push({
    record_id: 'att_closed',
    fields: {
      姓名: [{ record_ids: ['staff_emp'] }],
      考勤人: [{ id: 'ou_emp' }],
      出勤日: todayStart(),
      开始时间: todayStart() + 9 * 3600000,
      结束时间: todayStart() + 18 * 3600000,
      工时: 9,
    },
  });
  await withServer(makeApp(gateway), async (base) => {
    const res = await fetch(base + '/staff/attendance/att_closed', {
      method: 'PATCH',
      headers: { 'x-test-openid': 'ou_admin', 'content-type': 'application/json' },
      body: JSON.stringify({ staffRecordId: 'staff_emp', date: todayKey(), start: '09:00', end: '' }),
    });
    assert.equal(res.status, 200);
    const update = gateway.calls.update.find((item) => item.key === 'attendance' && item.id === 'att_closed');
    assert.ok(update);
    assert.equal(update.fields.endAt, null, '结束时间要真正清空');
    assert.equal(update.fields.hours, null, '工时也要清空');
  });
});


test('今天不上班：本人写零时长哨兵（开始=结束=当天 00:00、工时 0）', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/not-working', 'ou_emp', {});
    assert.equal(created.status, 201);
    assert.equal(gateway.calls.create.length, 1);
    const fields = gateway.calls.create[0].fields;
    assert.equal(fields.staff[0], 'staff_emp');
    assert.equal(fields.staffUser[0].id, 'ou_emp');
    assert.equal(fields.date, todayStart());
    assert.equal(fields.startAt, todayStart());
    assert.equal(fields.endAt, todayStart());
    assert.equal(fields.hours, 0);
  });
});

test('今天不上班：代打卡人给被考勤人写，考勤人字段写操作人', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/not-working', 'ou_att_only', { staffRecordId: 'staff_emp' });
    assert.equal(created.status, 201);
    assert.equal(gateway.calls.create[0].fields.staff[0], 'staff_emp');
    assert.equal(gateway.calls.create[0].fields.staffUser[0].id, 'ou_att_only');
  });
});

test('今天不上班：重复点幂等；已有正常考勤则拒绝', async () => {
  const gateway = makeGateway();
  gateway.attendance.push({
    record_id: 'att_leave',
    fields: {
      姓名: [{ record_ids: ['staff_emp'] }],
      考勤人: [{ id: 'ou_emp' }],
      出勤日: todayStart(),
      开始时间: todayStart(),
      结束时间: todayStart(),
      工时: 0,
    },
  });
  await withServer(makeApp(gateway), async (base) => {
    const reused = await post(base, '/staff/attendance/not-working', 'ou_emp', {});
    assert.equal(reused.status, 200);
    assert.equal((await reused.json()).reused, true);
    assert.equal(gateway.calls.create.length, 0);

    gateway.attendance.push({
      record_id: 'att_normal',
      fields: {
        姓名: [{ record_ids: ['staff_emp'] }],
        考勤人: [{ id: 'ou_emp' }],
        出勤日: todayStart(),
        开始时间: todayStart() + 9 * 3600000,
      },
    });
    const denied = await post(base, '/staff/attendance/not-working', 'ou_emp', {});
    assert.equal(denied.status, 400);
    assert.match((await denied.json()).error, /已有考勤记录/);
    assert.equal(gateway.calls.create.length, 0);
  });
});

test('今天不上班后本人又来上班：先清哨兵，再建正常上班记录', async () => {
  const gateway = makeGateway();
  gateway.attendance.push({
    record_id: 'att_leave',
    fields: {
      姓名: [{ record_ids: ['staff_emp'] }],
      考勤人: [{ id: 'ou_emp' }],
      出勤日: todayStart(),
      开始时间: todayStart(),
      结束时间: todayStart(),
      工时: 0,
    },
  });
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/clock-in', 'ou_emp', {});
    assert.equal(created.status, 201);
    assert.deepEqual(gateway.calls.delete, [{ key: 'attendance', id: 'att_leave' }]);
    assert.equal(gateway.calls.create.length, 1);
    assert.equal(gateway.calls.create[0].fields.startAt > todayStart(), true);
    assert.equal(gateway.calls.create[0].fields.endAt, undefined);
  });
});

test('考勤编辑/删除窗口：只有今天可改，历史只读，且不能把今天改成历史日期', async () => {
  const gateway = makeGateway();
  gateway.attendance.push({
    record_id: 'att_yesterday',
    fields: {
      姓名: [{ record_ids: ['staff_emp'] }], 考勤人: [{ id: 'ou_admin' }],
      出勤日: yesterdayStart(), 开始时间: yesterdayStart() + 9 * 3600000,
      结束时间: yesterdayStart() + 18 * 3600000, 工时: 9,
    },
  });
  gateway.attendance.push({
    record_id: 'att_today',
    fields: {
      姓名: [{ record_ids: ['staff_emp'] }], 考勤人: [{ id: 'ou_admin' }],
      出勤日: todayStart(), 开始时间: todayStart() + 9 * 3600000,
      结束时间: todayStart() + 18 * 3600000, 工时: 9,
    },
  });
  await withServer(makeApp(gateway), async (base) => {
    const oldEdit = await patch(base, '/staff/attendance/att_yesterday', 'ou_admin', {
      staffRecordId: 'staff_emp', date: todayKey(), start: '09:00', end: '18:00',
    });
    assert.equal(oldEdit.status, 400);
    assert.match((await oldEdit.json()).error, /只能修改或删除今天/);

    const oldDelete = await del(base, '/staff/attendance/att_yesterday', 'ou_admin');
    assert.equal(oldDelete.status, 400);

    const moveToday = await patch(base, '/staff/attendance/att_today', 'ou_admin', {
      staffRecordId: 'staff_emp', date: todayKey().replace(/\d{2}$/, '01'), start: '09:00', end: '18:00',
    });
    assert.equal(moveToday.status, 400, '不能把今天的记录改成历史日期');

    const todayEdit = await patch(base, '/staff/attendance/att_today', 'ou_admin', {
      staffRecordId: 'staff_emp', date: todayKey(), start: '10:00', end: '19:00',
    });
    assert.equal(todayEdit.status, 200);

    const todayDelete = await del(base, '/staff/attendance/att_today', 'ou_admin');
    assert.equal(todayDelete.status, 200);
    assert.ok(gateway.calls.delete.some((item) => item.id === 'att_today'));
  });
});

test('昨天有未下班记录不挡今天上班；下班只收今天', async () => {
  const gateway = makeGateway();
  gateway.attendance.push({
    record_id: 'att_old',
    fields: {
      姓名: [{ record_ids: ['staff_emp'] }],
      考勤人: [{ id: 'ou_emp' }],
      出勤日: yesterdayStart(),
      开始时间: yesterdayStart() + 9 * 3600000,
    },
  });
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/clock-in', 'ou_emp', {});
    assert.equal(created.status, 201, '昨天未下班不再挡住今天上班');
    assert.equal(gateway.calls.create[0].fields.date, todayStart());

    const done = await post(base, '/staff/attendance/clock-out', 'ou_emp', {});
    assert.equal(done.status, 400, '没有今天的上班记录，不能拿昨天的记录算工时');
    assert.match((await done.json()).error, /更早的未下班记录/);
    assert.equal(gateway.calls.update.length, 0);
  });
});
