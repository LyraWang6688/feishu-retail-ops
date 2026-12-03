'use strict';

/**
 * 考勤上下班的共享读取 / 下班逻辑（2026-11-29）。
 *
 * 路由 POST /workbench/staff/attendance/clock-out 和飞书卡片「下班」按钮共用这一份，
 * 避免两处各写一遍「找今天未结束记录 / 算工时 / 写 endAt」。
 */
const { shanghaiDayOf, shanghaiDayStart } = require('../utils/shanghaiDay');

const firstCell = (value) => (Array.isArray(value) ? value[0] : value);
const linkedIdOf = (value) => {
  const cell = firstCell(value);
  if (!cell) return '';
  const ids = cell.record_ids || cell.link_record_ids || (cell.record_id ? [cell.record_id] : []);
  return String((Array.isArray(ids) ? ids[0] : ids) || '').trim();
};

/** 考勤记录 → 页面/服务用的统一形状。 */
const mapAttendance = (row, fields) => {
  const user = firstCell(row?.fields?.[fields.staffUser]) || {};
  return {
    recordId: row?.record_id,
    staffRecordId: linkedIdOf(row?.fields?.[fields.staff]),
    // 「考勤人」= 实际操作人（谁点的就写谁），不是被考勤对象。
    operatorOpenId: String(user.id || '').trim(),
    date: Number(row?.fields?.[fields.date]) || 0,
    startAt: Number(row?.fields?.[fields.startAt]) || 0,
    endAt: Number(row?.fields?.[fields.endAt]) || 0,
    hours: Number(row?.fields?.[fields.hours]) || 0,
  };
};

/** 某个人的未结束记录（dayStart 为 null 时不限日期），按开始时间倒序。 */
const openRecordsOf = async (gateway, staffRecordId, dayStart = null) => {
  const fields = gateway.table('attendance').fields;
  const rows = await gateway.listAll('attendance');
  return (rows || [])
    .map((row) => mapAttendance(row, fields))
    .filter((row) => row.staffRecordId === staffRecordId && !row.endAt
      && (dayStart == null || row.date === dayStart))
    .sort((left, right) => right.startAt - left.startAt);
};

const todayOpenOf = async (gateway, staffRecordId, now = Date.now()) => {
  const todayStart = shanghaiDayStart(shanghaiDayOf(now));
  return (await openRecordsOf(gateway, staffRecordId, todayStart))[0] || null;
};

/** 今天的全部记录（含已结束、含“今天不上班”哨兵）。 */
const todayRecordsOf = async (gateway, staffRecordId, now = Date.now()) => {
  const fields = gateway.table('attendance').fields;
  const todayStart = shanghaiDayStart(shanghaiDayOf(now));
  const rows = await gateway.listAll('attendance');
  return (rows || [])
    .map((row) => mapAttendance(row, fields))
    .filter((row) => row.staffRecordId === staffRecordId && row.date === todayStart)
    .sort((left, right) => left.startAt - right.startAt);
};

/** “今天不上班”哨兵：开始=结束=当天 00:00、工时 0，不占用正常上下班。 */
const isNotWorkingRecord = (row) => Boolean(row)
  && Number(row.hours) === 0
  && Number(row.startAt) > 0
  && Number(row.startAt) === Number(row.endAt);

/** 本人后来又上班时，清掉当天的“不上班”哨兵。 */
const clearNotWorkingToday = async ({ gateway, staffRecordId, now = Date.now() } = {}) => {
  const todayStart = shanghaiDayStart(shanghaiDayOf(now));
  const fields = gateway.table('attendance').fields;
  const rows = await gateway.listAll('attendance');
  const sentinels = (rows || [])
    .map((row) => mapAttendance(row, fields))
    .filter((row) => row.staffRecordId === staffRecordId && row.date === todayStart && isNotWorkingRecord(row));
  for (const row of sentinels) await gateway.delete('attendance', row.recordId);
  return sentinels.map((row) => row.recordId);
};

const latestOpenOf = async (gateway, staffRecordId) => (
  (await openRecordsOf(gateway, staffRecordId, null))[0] || null
);

/**
 * 给某个人打下班卡（只收今天；昨天未结束的旧记录不碰）。
 * ok=true 时返回 recordId/endAt/hours；否则 reason = no_open / old_open / bad_time。
 */
const clockOutToday = async ({ gateway, staffRecordId, now = Date.now() } = {}) => {
  const open = await todayOpenOf(gateway, staffRecordId, now);
  if (!open) {
    const older = await latestOpenOf(gateway, staffRecordId);
    return { ok: false, reason: older ? 'old_open' : 'no_open' };
  }
  if (now <= open.startAt) return { ok: false, reason: 'bad_time' };
  const hours = Math.round(((now - open.startAt) / 3600000) * 10) / 10;
  await gateway.update('attendance', open.recordId, { endAt: now, hours });
  return { ok: true, recordId: open.recordId, endAt: now, hours };
};

module.exports = {
  mapAttendance, openRecordsOf, todayOpenOf, latestOpenOf, clockOutToday,
  todayRecordsOf, isNotWorkingRecord, clearNotWorkingToday,
};
