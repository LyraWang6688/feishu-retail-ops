'use strict';

const STAFF_API = Object.freeze({
  me: '/api/workbench/staff/me',
  roster: '/api/workbench/staff',
  attendance: '/api/workbench/staff/attendance',
  notWorking: '/api/workbench/staff/attendance/not-working',
});

const STAFF_TEXTS = Object.freeze({
  forbidden: '当前账号没有工作台权限',
  roleForbidden: '当前角色没有这个操作权限',
  staffMissing: '花名册里没有这个人员',
  staffInactive: '该人员已离职',
  staffNotAttending: '该人员未开启考勤',
  alreadyClockedIn: '已打上班卡',
  badRange: '日期范围不对',
  needStaff: '请选择人员',
  recordNotFound: '考勤记录不存在',
  hasAttendanceToday: '当天已打上班卡，不能标记为未上班',
  badStatus: '打卡状态只能是上班或不上班',
  onlyTodayEditable: '只能修改或删除今天的考勤记录',
});

module.exports = { STAFF_API, STAFF_TEXTS };
