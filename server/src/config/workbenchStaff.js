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
  alreadyClockedIn: '当前已有进行中的考勤，请先打下班卡',
  noOpenAttendance: '还没有上班记录，请先打上班卡',
  oldOpenAttendance: '有更早的未下班记录，请先在人员管理里补卡',
  badRange: '日期范围不对',
  badTime: '开始/结束时间不对',
  needStaff: '请选择人员',
  recordNotFound: '考勤记录不存在',
  hasAttendanceToday: '今天已有考勤记录，不能标记不上班',
  onlyTodayEditable: '只能修改或删除今天的考勤记录',
});

// 18:00 考勤提醒卡片（用户可见文案；service 里不写中文）
const ATTENDANCE_CARD_TEXTS = Object.freeze({
  button: '下班',
  processing: '已收到，正在下班…',
  noActor: '没有识别到操作人',
  notYours: '这张卡不是你的，不能替别人下班',
  doneText: '今天的下班卡已打好。',
  doneLine: '已下班：{time} · 工时 {hours} 小时',
  success: '已下班 {time} · 工时 {hours} 小时',
});

module.exports = { STAFF_API, STAFF_TEXTS, ATTENDANCE_CARD_TEXTS };
