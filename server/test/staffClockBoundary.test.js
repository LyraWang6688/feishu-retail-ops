'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { todayStart, yesterdayStart, makeGateway, makeApp, withServer } = require('./support/staffFixtures');

const post = (base, path, openId, body) => fetch(base + path, {
  method: 'POST', headers: { 'x-test-openid': openId, 'content-type': 'application/json' },
  body: JSON.stringify(body || {}),
});
const patch = (base, path, openId, body) => fetch(base + path, {
  method: 'PATCH', headers: { 'x-test-openid': openId, 'content-type': 'application/json' },
  body: JSON.stringify(body || {}),
});
const del = (base, path, openId) => fetch(base + path, { method: 'DELETE', headers: { 'x-test-openid': openId } });

const dayRow = (id, staffId, date, status, operator = 'ou_emp') => ({
  record_id: id,
  fields: { 姓名: [{ record_ids: [staffId] }], 考勤人: [{ id: operator }], 出勤日: date, 打卡状态: status },
});

test('纯考勤人可代打上班卡：写被考勤人的记录，考勤人字段写操作人', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/clock-in', 'ou_att_only', { staffRecordId: 'staff_emp' });
    assert.equal(created.status, 201);
    assert.equal(gateway.calls.create.length, 1);
    assert.equal(gateway.calls.create[0].fields.staff[0], 'staff_emp');
    assert.equal(gateway.calls.create[0].fields.staffUser[0].id, 'ou_att_only', '代打卡写操作人');
    assert.equal(gateway.calls.create[0].fields.status, '上班');
    assert.equal(gateway.calls.create[0].fields.date, todayStart());
  });
});

test('纯考勤人没有 attendance.write：不能手工新增考勤', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const denied = await post(base, '/staff/attendance', 'ou_att_only', { staffRecordId: 'staff_emp', date: '2026-11-25', status: '上班' });
    assert.equal(denied.status, 403);
    assert.equal(gateway.calls.create.length, 0);
  });
});

test('上班：只写打卡状态=上班（不写开始/结束/工时）；今天已上班再点提示已打过上班卡', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/clock-in', 'ou_emp', { staffRecordId: 'staff_noatt' });
    assert.equal(created.status, 201, '店员只能给自己打上班卡，body 里的别人被忽略');
    assert.equal(gateway.calls.create[0].fields.staff[0], 'staff_emp');
    assert.equal(gateway.calls.create[0].fields.status, '上班');
    assert.equal(gateway.calls.create[0].fields.startAt, undefined);
    assert.equal(gateway.calls.create[0].fields.hours, undefined);
    gateway.attendance.push(dayRow('att_present', 'staff_emp', todayStart(), '上班'));
    const again = await post(base, '/staff/attendance/clock-in', 'ou_emp', {});
    assert.equal(again.status, 400);
    assert.match((await again.json()).error, /已打上班卡/);
    assert.equal(gateway.calls.create.length, 1, '重复点不新建');
  });
});

test('未上班 -> 上班：直接更新同一天的记录为上班，不新建/不删除', async () => {
  const gateway = makeGateway();
  gateway.attendance.push(dayRow('att_absent', 'staff_emp', todayStart(), '不上班'));
  await withServer(makeApp(gateway), async (base) => {
    const res = await post(base, '/staff/attendance/clock-in', 'ou_emp', {});
    assert.equal(res.status, 200);
    assert.equal(gateway.calls.create.length, 0);
    assert.equal(gateway.calls.delete.length, 0);
    assert.equal(gateway.calls.update.length, 1);
    assert.equal(gateway.calls.update[0].id, 'att_absent');
    assert.equal(gateway.calls.update[0].fields.status, '上班');
  });
});

test('未打卡 -> 未上班：写 打卡状态=不上班（不再写零时长哨兵）', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/not-working', 'ou_emp', {});
    assert.equal(created.status, 201);
    assert.equal(gateway.calls.create[0].fields.status, '不上班');
    assert.equal(gateway.calls.create[0].fields.startAt, undefined);
    assert.equal(gateway.calls.create[0].fields.hours, undefined);
  });
});

test('未上班：代打卡人给被考勤人写，考勤人字段写操作人；重复点幂等', async () => {
  const gateway = makeGateway();
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/not-working', 'ou_att_only', { staffRecordId: 'staff_emp' });
    assert.equal(created.status, 201);
    assert.equal(gateway.calls.create[0].fields.staff[0], 'staff_emp');
    assert.equal(gateway.calls.create[0].fields.status, '不上班');
    assert.equal(gateway.calls.create[0].fields.staffUser[0].id, 'ou_att_only');
    gateway.attendance.push(dayRow('att_leave', 'staff_emp', todayStart(), '不上班'));
    const reused = await post(base, '/staff/attendance/not-working', 'ou_emp', {});
    assert.equal(reused.status, 200);
    assert.equal((await reused.json()).reused, true);
    assert.equal(gateway.calls.create.length, 1);
  });
});

test('已上班不能再标未上班；未上班后再上班用同一条记录', async () => {
  const gateway = makeGateway();
  gateway.attendance.push(dayRow('att_present', 'staff_emp', todayStart(), '上班'));
  await withServer(makeApp(gateway), async (base) => {
    const denied = await post(base, '/staff/attendance/not-working', 'ou_emp', {});
    assert.equal(denied.status, 400);
    assert.match((await denied.json()).error, /已打上班卡|未上班/);
    gateway.attendance[gateway.attendance.length - 1].fields.打卡状态 = '不上班';
    const created = await post(base, '/staff/attendance/clock-in', 'ou_emp', {});
    assert.equal(created.status, 200);
    assert.equal(gateway.calls.update[0].fields.status, '上班');
    assert.equal(gateway.calls.create.length, 0);
  });
});

test('管理补记/修改：date + status（不再有开始/结束时间）；历史只读，今天可改可删', async () => {
  const gateway = makeGateway();
  gateway.attendance.push(dayRow('att_yesterday', 'staff_emp', yesterdayStart(), '上班'));
  gateway.attendance.push(dayRow('att_today', 'staff_emp', todayStart(), '上班'));
  await withServer(makeApp(gateway), async (base) => {
    const add = await post(base, '/staff/attendance', 'ou_admin', { staffRecordId: 'staff_emp', date: '2026-11-25', status: '上班' });
    assert.equal(add.status, 201);
    assert.equal(gateway.calls.create[0].fields.status, '上班');
    assert.equal(gateway.calls.create[0].fields.startAt, undefined);
    assert.equal(gateway.calls.create[0].fields.hours, undefined);
    const bad = await post(base, '/staff/attendance', 'ou_admin', { staffRecordId: 'staff_emp', date: '2026-11-24', status: '未打卡' });
    assert.equal(bad.status, 400);
    const oldEdit = await patch(base, '/staff/attendance/att_yesterday', 'ou_admin', { status: '不上班' });
    assert.equal(oldEdit.status, 400);
    assert.match((await oldEdit.json()).error, /只能修改或删除今天/);
    const oldDelete = await del(base, '/staff/attendance/att_yesterday', 'ou_admin');
    assert.equal(oldDelete.status, 400);
    const todayEdit = await patch(base, '/staff/attendance/att_today', 'ou_admin', { status: '不上班' });
    assert.equal(todayEdit.status, 200);
    assert.equal(gateway.calls.update[0].fields.status, '不上班');
    const todayDelete = await del(base, '/staff/attendance/att_today', 'ou_admin');
    assert.equal(todayDelete.status, 200);
    assert.ok(gateway.calls.delete.some((item) => item.id === 'att_today'));
  });
});

test('昨天有已上班记录不挡今天上班；下班接口已删除', async () => {
  const gateway = makeGateway();
  gateway.attendance.push(dayRow('att_old', 'staff_emp', yesterdayStart(), '上班'));
  await withServer(makeApp(gateway), async (base) => {
    const created = await post(base, '/staff/attendance/clock-in', 'ou_emp', {});
    assert.equal(created.status, 201);
    assert.equal(gateway.calls.create[0].fields.date, todayStart());
    const done = await post(base, '/staff/attendance/clock-out', 'ou_emp', {});
    assert.equal(done.status, 404, '下班接口已删除');
  });
});
