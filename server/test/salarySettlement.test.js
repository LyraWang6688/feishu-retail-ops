'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DAY, makeGateway, makeApp, withServer } = require('./support/staffFixtures');

const get = (base, path, openId) => fetch(base + path, { headers: { 'x-test-openid': openId } });
const post = (base, path, openId, body) => fetch(base + path, {
  method: 'POST',
  headers: { 'x-test-openid': openId, 'content-type': 'application/json' },
  body: JSON.stringify(body || {}),
});

const addAttendance = (gateway, recordId, day, status = '上班') => {
  gateway.attendance.push({
    record_id: recordId,
    fields: {
      姓名: [{ record_ids: ['staff_emp'] }],
      考勤人: [{ id: 'ou_emp' }],
      出勤日: DAY(day),
      开始时间: DAY(day) + 9 * 3600000,
      结束时间: DAY(day) + 18 * 3600000,
      打卡状态: status,
    },
  });
};

test('工资预览：同一出勤日多条只算 1 天，只看 打卡状态=上班（未上班/未打卡不算）', async () => {
  const gateway = makeGateway();
  gateway.attendance.length = 0;
  addAttendance(gateway, 'att_day1', '2026-11-24');
  addAttendance(gateway, 'att_day2a', '2026-11-26');
  addAttendance(gateway, 'att_day2b', '2026-11-26');
  addAttendance(gateway, 'att_off', '2026-11-25', '不上班');
  addAttendance(gateway, 'att_missing', '2026-11-25', '未打卡');
  await withServer(makeApp(gateway), async (base) => {
    const res = await get(base, '/salary/preview?staffRecordId=staff_emp&start=2026-11-24&end=2026-11-26', 'ou_settle');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.days, 2);
    assert.equal(body.dailyWage, 200);
    assert.equal(body.grossAmount, 400);
    assert.equal(body.nextPayDate, DAY('2026-11-27'));
  });
});

test('工资结算：应发自动、扣除手填、实发自动，写工资结算表', async () => {
  const gateway = makeGateway();
  gateway.attendance.length = 0;
  addAttendance(gateway, 'att_day1', '2026-11-24');
  addAttendance(gateway, 'att_day2', '2026-11-26');
  await withServer(makeApp(gateway), async (base) => {
    const res = await post(base, '/salary/settlements', 'ou_settle', {
      staffRecordId: 'staff_emp', start: '2026-11-24', end: '2026-11-26',
      deduction: 50, deductionNote: '迟到扣款',
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.settlement.grossAmount, 400);
    assert.equal(body.settlement.deduction, 50);
    assert.equal(body.settlement.netAmount, 350);
    assert.equal(gateway.calls.create.length, 1);
    const fields = gateway.calls.create[0].fields;
    assert.equal(fields.staff[0], 'staff_emp');
    assert.equal(fields.periodStart, DAY('2026-11-24'));
    assert.equal(fields.periodEnd, DAY('2026-11-26'));
    assert.equal(fields.grossAmount, 400);
    assert.equal(fields.deduction, 50);
    assert.equal(fields.netAmount, 350);
    assert.equal(fields.nextPayDate, DAY('2026-11-27'));
    assert.equal(fields.deductionNote, '迟到扣款');
  });
});

test('工资权限：店员只看本人，结算人可看全员并结算', async () => {
  const gateway = makeGateway();
  gateway.salarySettlement.push({
    record_id: 'salary_emp',
    fields: {
      姓名: [{ record_ids: ['staff_emp'] }], 结算日: DAY('2026-11-30'),
      结算开始日: DAY('2026-11-24'), 结算结束日: DAY('2026-11-26'),
      应发金额: 400, 扣除金额: 0, 实发金额: 400, 下一个计薪日: DAY('2026-11-27'),
    },
  });
  await withServer(makeApp(gateway), async (base) => {
    const emp = await get(base, '/salary', 'ou_emp');
    assert.equal(emp.status, 200);
    const empBody = await emp.json();
    assert.equal(empBody.canSettle, false);
    assert.equal(empBody.settlements.length, 1);
    assert.equal(empBody.settlements[0].staffRecordId, 'staff_emp');

    const settle = await get(base, '/salary', 'ou_settle');
    assert.equal(settle.status, 200);
    const settleBody = await settle.json();
    assert.equal(settleBody.canSettle, true);
    assert.equal(settleBody.settlements.length, 1);

    const denied = await get(base, '/salary/employees', 'ou_emp');
    assert.equal(denied.status, 403);
    const employees = await get(base, '/salary/employees', 'ou_settle');
    assert.equal(employees.status, 200);
  });
});

test('工资结算：同员工同周期重复拒绝；扣除超额/缺说明拒绝', async () => {
  const gateway = makeGateway();
  gateway.attendance.length = 0;
  addAttendance(gateway, 'att_day1', '2026-11-24');
  await withServer(makeApp(gateway), async (base) => {
    const first = await post(base, '/salary/settlements', 'ou_settle', {
      staffRecordId: 'staff_emp', start: '2026-11-24', end: '2026-11-24', deduction: 0,
    });
    assert.equal(first.status, 201);
    const fields = gateway.calls.create[0].fields;
    gateway.salarySettlement.push({
      record_id: 'salary_one',
      fields: {
        姓名: [{ record_ids: ['staff_emp'] }],
        结算日: fields.settlementDate,
        结算开始日: fields.periodStart,
        结算结束日: fields.periodEnd,
        应发金额: fields.grossAmount,
        扣除金额: fields.deduction,
        实发金额: fields.netAmount,
        下一个计薪日: fields.nextPayDate,
      },
    });
    const duplicate = await post(base, '/salary/settlements', 'ou_settle', {
      staffRecordId: 'staff_emp', start: '2026-11-24', end: '2026-11-24', deduction: 0,
    });
    assert.equal(duplicate.status, 409);

    const tooMuch = await post(base, '/salary/settlements', 'ou_settle', {
      staffRecordId: 'staff_emp', start: '2026-11-24', end: '2026-11-24', deduction: 300, deductionNote: '扣款',
    });
    assert.equal(tooMuch.status, 400);
    const noNote = await post(base, '/salary/settlements', 'ou_settle', {
      staffRecordId: 'staff_emp', start: '2026-11-24', end: '2026-11-24', deduction: 10,
    });
    assert.equal(noNote.status, 400);
  });
});
