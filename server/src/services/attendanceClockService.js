'use strict';

/**
 * 考勤打卡状态读写（2026-12-19 业务负责人新口径）。
 * · 只打上班卡，不再打下班卡、不算工时；
 * · 表内 考勤记录.打卡状态：上班 / 不上班 / 未打卡；
 * · 一个人一天一条状态记录；当天没有记录 ⇒ 页面显示「未打卡」。
 */
const { shanghaiDayOf, shanghaiDayStart } = require('../utils/shanghaiDay');
const { ATTENDANCE_STATUS, attendanceStatusLabel } = require('../config/attendanceStatus');
const { relation } = require('./v1ReferenceResolver');

const firstCell = (value) => (Array.isArray(value) ? value[0] : value);
const linkedIdOf = (value) => {
  const cell = firstCell(value);
  if (!cell) return '';
  const ids = cell.record_ids || cell.link_record_ids || (cell.record_id ? [cell.record_id] : []);
  return String((Array.isArray(ids) ? ids[0] : ids) || '').trim();
};

/** 考勤记录 → 页面/服务用的统一形状（状态固定三态；表内部存 上班/不上班）。 */
const mapAttendance = (row, fields) => {
  const user = firstCell(row?.fields?.[fields.staffUser]) || {};
  const rawStatus = String(row?.fields?.[fields.status] ?? '').trim();
  return {
    recordId: row?.record_id,
    staffRecordId: linkedIdOf(row?.fields?.[fields.staff]),
    // 「考勤人」= 实际操作人（谁点的就写谁），不是被考勤对象。
    operatorOpenId: String(user.id || '').trim(),
    date: Number(row?.fields?.[fields.date]) || 0,
    status: rawStatus || ATTENDANCE_STATUS.MISSING,
    statusLabel: attendanceStatusLabel(rawStatus),
  };
};

/** 某人某天的全部记录（正常只有 1 条）。 */
const recordsOfDay = async (gateway, staffRecordId, dayStart) => {
  const fields = gateway.table('attendance').fields;
  const rows = await gateway.listAll('attendance');
  return (rows || [])
    .map((row) => mapAttendance(row, fields))
    .filter((row) => row.staffRecordId === staffRecordId && row.date === dayStart);
};

/** 今天的全部记录（兼容旧调用名）。 */
const todayRecordsOf = async (gateway, staffRecordId, now = Date.now()) => {
  const todayStart = shanghaiDayStart(shanghaiDayOf(now));
  return recordsOfDay(gateway, staffRecordId, todayStart);
};

const isPresentAttendance = (row) => Boolean(row) && String(row.status || '').trim() === ATTENDANCE_STATUS.PRESENT;
/** 当天已经处理过（已上班 或 未上班）——9 点弹窗不再催。 */
const isHandledAttendance = (row) => Boolean(row) && [ATTENDANCE_STATUS.PRESENT, ATTENDANCE_STATUS.ABSENT].includes(String(row.status || '').trim());

/**
 * 打上班卡：
 * · 今天已上班 ⇒ { ok:false, reason:'already' }（不重复建）；
 * · 今天未上班 / 未打卡 已有记录 ⇒ 改同一条为上班（不新建重复）；
 * · 今天无记录 ⇒ 新建 上班 记录（只写 出勤日/姓名/考勤人/打卡状态）。
 */
const clockInToday = async ({ gateway, staffRecordId, operatorOpenId = '', now = Date.now() } = {}) => {
  const todayStart = shanghaiDayStart(shanghaiDayOf(now));
  const existing = await recordsOfDay(gateway, staffRecordId, todayStart);
  if (existing.some(isPresentAttendance)) return { ok: false, reason: 'already' };
  const target = existing.find((row) => row.status === ATTENDANCE_STATUS.ABSENT)
    || existing.find((row) => row.status === ATTENDANCE_STATUS.MISSING)
    || existing[0]
    || null;
  if (target) {
    await gateway.update('attendance', target.recordId, {
      status: ATTENDANCE_STATUS.PRESENT,
      staffUser: [{ id: operatorOpenId }],
    });
    return { ok: true, recordId: target.recordId, updated: true, status: ATTENDANCE_STATUS.PRESENT };
  }
  const created = await gateway.create('attendance', {
    staff: relation(staffRecordId),
    // 谁点的就写谁：本人点=本人；考勤人代打卡=考勤人。
    staffUser: [{ id: operatorOpenId }],
    date: todayStart,
    status: ATTENDANCE_STATUS.PRESENT,
  });
  return { ok: true, recordId: created.recordId, updated: false, status: ATTENDANCE_STATUS.PRESENT };
};

/**
 * 标记未上班：
 * · 今天已上班 ⇒ { ok:false, reason:'already_present' }；
 * · 今天已是不上班 ⇒ 幂等复用；
 * · 今天有未打卡记录 ⇒ 改同一条；没有记录 ⇒ 新建 不上班。
 */
const markNotWorkingToday = async ({ gateway, staffRecordId, operatorOpenId = '', now = Date.now() } = {}) => {
  const todayStart = shanghaiDayStart(shanghaiDayOf(now));
  const existing = await recordsOfDay(gateway, staffRecordId, todayStart);
  if (existing.some(isPresentAttendance)) return { ok: false, reason: 'already_present' };
  const absent = existing.find((row) => row.status === ATTENDANCE_STATUS.ABSENT);
  if (absent) return { ok: true, recordId: absent.recordId, reused: true, status: ATTENDANCE_STATUS.ABSENT };
  const target = existing.find((row) => row.status === ATTENDANCE_STATUS.MISSING) || existing[0] || null;
  if (target) {
    await gateway.update('attendance', target.recordId, {
      status: ATTENDANCE_STATUS.ABSENT,
      staffUser: [{ id: operatorOpenId }],
    });
    return { ok: true, recordId: target.recordId, reused: false, status: ATTENDANCE_STATUS.ABSENT };
  }
  const created = await gateway.create('attendance', {
    staff: relation(staffRecordId),
    staffUser: [{ id: operatorOpenId }],
    date: todayStart,
    status: ATTENDANCE_STATUS.ABSENT,
  });
  return { ok: true, recordId: created.recordId, reused: false, status: ATTENDANCE_STATUS.ABSENT };
};

module.exports = {
  mapAttendance, recordsOfDay, todayRecordsOf, clockInToday, markNotWorkingToday,
  isPresentAttendance, isHandledAttendance,
};
