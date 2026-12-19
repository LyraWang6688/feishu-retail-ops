'use strict';

/**
 * 考勤打卡状态（2026-12-19 业务负责人定稿）。
 * · 表里存：上班 / 不上班 / 未打卡（考勤记录·打卡状态 单选）。
 * · 页面显示：已上班 / 未上班 / 未打卡。
 * · 当天没有记录 ⇒ 未打卡（页面默认显示，不写空记录）。
 * · 工资只认：打卡状态 = 上班（已上班）的日期数。
 */
const ATTENDANCE_STATUS = Object.freeze({
  PRESENT: '上班',
  ABSENT: '不上班',
  MISSING: '未打卡',
});

const ATTENDANCE_STATUS_LABELS = Object.freeze({
  [ATTENDANCE_STATUS.PRESENT]: '已上班',
  [ATTENDANCE_STATUS.ABSENT]: '未上班',
  [ATTENDANCE_STATUS.MISSING]: '未打卡',
});

const attendanceStatusLabel = (status) => ATTENDANCE_STATUS_LABELS[String(status || '').trim()]
  || ATTENDANCE_STATUS_LABELS[ATTENDANCE_STATUS.MISSING];

module.exports = { ATTENDANCE_STATUS, ATTENDANCE_STATUS_LABELS, attendanceStatusLabel };
