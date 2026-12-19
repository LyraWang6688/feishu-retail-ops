'use strict';

/**
 * 工作台「人员管理 / 考勤」路由（2026-11-26）。
 *
 * 权限：actor 由父 router 的 loadWorkbenchActor 注入；写操作走 requirePermission。
 * 口径：
 *   · 管理员：读写全员；
 *   · 考勤人：看全员 + 替别人打上班卡/标未上班（不给改/删）；
 *   · 店员：只读本人、只打本人的卡（服务端强制，不信任前端传的 staffRecordId）。
 *
 * 2026-11-27：
 *   · 一人多角色 ⇒ 用 canAny(actor.roleNames, …) 判断，不再看 actor.role 单值；
 *   · 考勤记录的「考勤人」= 实际操作人（代打卡写考勤人，不写被考勤人）；
 *   · 只打上班卡：三种状态 未打卡 / 已上班 / 未上班；不再计算工时或下班打卡。
 */
const express = require('express');
const { V1BitableGateway } = require('../../services/v1BitableGateway');
const { relation } = require('../../services/v1ReferenceResolver');
const { StaffDirectoryService } = require('../../services/staffDirectoryService');
const { loadWorkbenchActor, requirePermission } = require('../../services/authorizationService');
const { canAny, ROLES } = require('../../config/permissions');
const { ATTENDANCE_PROMPT } = require('../../config/attendancePrompt');
const { evaluateAttendancePrompt, shanghaiHour } = require('../../services/attendancePromptService');
const {
  mapAttendance, clockInToday, markNotWorkingToday,
} = require('../../services/attendanceClockService');
const { ATTENDANCE_STATUS } = require('../../config/attendanceStatus');
const { STAFF_TEXTS } = require('../../config/workbenchStaff');
const { shanghaiDayOf, shanghaiDayStart, addDays } = require('../../utils/shanghaiDay');
const { logInfo, logError } = require('../../utils/logger');

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));

const createWorkbenchStaffRoutes = ({ options = {} } = {}) => {
  const router = express.Router();
  const gateway = options.gateway || new V1BitableGateway();
  const directory = new StaffDirectoryService({ gateway });
  // staff 路由自身也保证有 actor（独立挂载/测试时可用）。
  router.use(loadWorkbenchActor({ gateway }));

  const attendanceFields = () => gateway.table('attendance').fields;

  router.get('/me', (req, res) => res.json({ success: true, actor: req.workbenchActor }));

  router.get('/', async (req, res) => {
    try {
      const all = await directory.listStaff();
      const actor = req.workbenchActor;
      const readAll = canAny(actor.roleNames, 'attendance.read.all');
      const readSelf = canAny(actor.roleNames, 'attendance.read.self');
      if (!readAll && !readSelf) {
        return res.status(403).json({ success: false, error: STAFF_TEXTS.roleForbidden });
      }
      const attending = all.filter((item) => item.attend);
      const staff = readAll ? attending : attending.filter((item) => item.recordId === actor.recordId);
      return res.json({ success: true, staff });
    } catch (error) {
      logError('workbench.staff.list.failed', { error: error.message });
      return res.status(502).json({ success: false, error: error.message });
    }
  });

  router.get('/attendance', async (req, res) => {
    try {
      const actor = req.workbenchActor;
      const today = shanghaiDayOf(Date.now());
      const from = isDay(req.query.from) ? req.query.from : addDays(today, -13);
      const to = isDay(req.query.to) ? req.query.to : today;
      if (from > to) throw badRequest(STAFF_TEXTS.badRange);
      const rows = await gateway.listAll('attendance');
      const attendingIds = new Set((await directory.listStaff())
        .filter((item) => item.attend).map((item) => item.recordId));
      const fromAt = shanghaiDayStart(from);
      const toAt = shanghaiDayStart(to) + 86400000 - 1;
      const readAll = canAny(actor.roleNames, 'attendance.read.all');
      const readSelf = canAny(actor.roleNames, 'attendance.read.self');
      if (!readAll && !readSelf) {
        return res.status(403).json({ success: false, error: STAFF_TEXTS.roleForbidden });
      }
      let list = (rows || []).map((row) => mapAttendance(row, attendanceFields()))
        .filter((row) => row.date >= fromAt && row.date <= toAt && attendingIds.has(row.staffRecordId));
      if (!readAll) {
        // 本人：按被考勤对象；旧数据里考勤人=本人，也一并兼容。
        list = list.filter((row) => row.staffRecordId === actor.recordId || row.operatorOpenId === actor.openId);
      } else if (req.query.staffRecordId) {
        list = list.filter((row) => row.staffRecordId === String(req.query.staffRecordId));
      }
      list.sort((left, right) => left.date - right.date || String(left.recordId).localeCompare(String(right.recordId)));
      return res.json({ success: true, from, to, attendance: list });
    } catch (error) {
      logError('workbench.staff.attendance.list.failed', { error: error.message });
      return res.status(error.statusCode || 502).json({ success: false, error: error.message });
    }
  });

  // 9 点考勤弹窗：只读；前端拿到 shouldPrompt / managed 后自己弹。
  router.get('/attendance/prompt', async (req, res) => {
    try {
      const actor = req.workbenchActor;
      const now = Date.now();
      const today = shanghaiDayOf(now);
      const todayStart = shanghaiDayStart(today);
      const roleNames = Array.isArray(actor.roleNames) ? actor.roleNames : [];
      const mustRead = ATTENDANCE_PROMPT.enabled
        && shanghaiHour(now) >= ATTENDANCE_PROMPT.hour
        && (actor.attend || roleNames.includes(ROLES.ATTENDANCE));
      // 9 点前 / 功能关闭 / 既不是被考勤人也不是考勤人：不读整张考勤表。
      if (!mustRead) {
        return res.json({ success: true, ...evaluateAttendancePrompt({
          actor, staff: [], clockedInIds: new Set(), now, date: today, config: ATTENDANCE_PROMPT,
        }) });
      }
      const rows = await gateway.listAll('attendance');
      const clockedInIds = new Set((rows || []).map((row) => mapAttendance(row, attendanceFields()))
        .filter((row) => row.date === todayStart
          && [ATTENDANCE_STATUS.PRESENT, ATTENDANCE_STATUS.ABSENT].includes(row.status))
        .map((row) => row.staffRecordId));
      const staff = await directory.listStaff();
      const data = evaluateAttendancePrompt({
        actor, staff, clockedInIds, now, date: today, config: ATTENDANCE_PROMPT,
      });
      return res.json({ success: true, ...data });
    } catch (error) {
      logError('workbench.staff.prompt.failed', { error: error.message });
      return res.status(502).json({ success: false, error: error.message });
    }
  });

  const readStatus = (body = {}) => {
    const status = String(body.status || '').trim();
    if (![ATTENDANCE_STATUS.PRESENT, ATTENDANCE_STATUS.ABSENT].includes(status)) throw badRequest(STAFF_TEXTS.badStatus);
    return status;
  };
  const readDateStatus = (body = {}) => {
    const date = String(body.date || '').trim();
    if (!isDay(date)) throw badRequest(STAFF_TEXTS.badRange);
    return { date, dateAt: shanghaiDayStart(date), status: readStatus(body) };
  };

  const targetStaffOf = async (req, staffRecordId) => {
    const actor = req.workbenchActor;
    const roles = Array.isArray(actor.roleNames) && actor.roleNames.length ? actor.roleNames : actor.role;
    const anyStaff = canAny(roles, 'attendance.clock.any');
    const id = anyStaff ? String(staffRecordId || actor.recordId) : actor.recordId;
    const staff = (await directory.listStaff()).find((item) => item.recordId === id);
    if (!staff) throw badRequest(STAFF_TEXTS.staffMissing);
    if (!staff.active) throw badRequest(STAFF_TEXTS.staffInactive);
    if (!staff.attend) throw badRequest(STAFF_TEXTS.staffNotAttending);
    return staff;
  };

  const activeStaffOf = async (recordId) => {
    const staff = (await directory.listStaff()).find((item) => item.recordId === String(recordId || ''));
    if (!staff) throw badRequest(STAFF_TEXTS.staffMissing);
    if (!staff.active) throw badRequest(STAFF_TEXTS.staffInactive);
    if (!staff.attend) throw badRequest(STAFF_TEXTS.staffNotAttending);
    return staff;
  };

  router.post('/attendance/clock-in', requirePermission('attendance.clock.self'), async (req, res) => {
    try {
      const staff = await targetStaffOf(req, req.body?.staffRecordId);
      const actor = req.workbenchActor;
      const result = await clockInToday({ gateway, staffRecordId: staff.recordId, operatorOpenId: actor.openId, now: Date.now() });
      if (!result.ok) throw badRequest(STAFF_TEXTS.alreadyClockedIn);
      logInfo('workbench.staff.clock.in', {
        record_id: result.recordId, staff_record_id: staff.recordId, updated: result.updated === true,
      });
      return res.status(result.updated ? 200 : 201).json({
        success: true, recordId: result.recordId, status: ATTENDANCE_STATUS.PRESENT,
      });
    } catch (error) {
      logError('workbench.staff.clock.in.failed', { error: error.message });
      return res.status(error.statusCode || 502).json({ success: false, error: error.message });
    }
  });

  // 「未上班」：写一条 打卡状态=不上班（同一天一人一条；已上班则不能改未上班）。
  router.post('/attendance/not-working', requirePermission('attendance.clock.self'), async (req, res) => {
    try {
      const staff = await targetStaffOf(req, req.body?.staffRecordId);
      const actor = req.workbenchActor;
      const result = await markNotWorkingToday({ gateway, staffRecordId: staff.recordId, operatorOpenId: actor.openId, now: Date.now() });
      if (!result.ok) throw badRequest(STAFF_TEXTS.hasAttendanceToday);
      logInfo('workbench.staff.attendance.not_working', {
        record_id: result.recordId, staff_record_id: staff.recordId, operator_open_id: actor.openId, reused: result.reused === true,
      });
      return res.status(result.reused ? 200 : 201).json({
        success: true, recordId: result.recordId, reused: result.reused === true, status: ATTENDANCE_STATUS.ABSENT,
      });
    } catch (error) {
      logError('workbench.staff.attendance.not_working.failed', { error: error.message });
      return res.status(error.statusCode || 502).json({ success: false, error: error.message });
    }
  });

  router.post('/attendance', requirePermission('attendance.write'), async (req, res) => {
    try {
      const staff = await activeStaffOf(req.body?.staffRecordId);
      const payload = readDateStatus(req.body);
      const actor = req.workbenchActor;
      const created = await gateway.create('attendance', {
        staff: relation(staff.recordId),
        staffUser: [{ id: actor.openId }],
        date: payload.dateAt,
        status: payload.status,
      });
      logInfo('workbench.staff.attendance.created', {
        record_id: created.recordId, staff_record_id: staff.recordId, date: payload.date, status: payload.status,
      });
      return res.status(201).json({ success: true, recordId: created.recordId, status: payload.status });
    } catch (error) {
      logError('workbench.staff.attendance.create.failed', { error: error.message });
      return res.status(error.statusCode || 502).json({ success: false, error: error.message });
    }
  });

  router.patch('/attendance/:recordId', requirePermission('attendance.write'), async (req, res) => {
    try {
      const recordId = String(req.params.recordId || '');
      const existing = await gateway.get('attendance', recordId);
      if (!existing) throw badRequest(STAFF_TEXTS.recordNotFound);
      const todayStart = shanghaiDayStart(shanghaiDayOf(Date.now()));
      if (mapAttendance(existing, attendanceFields()).date !== todayStart) {
        throw badRequest(STAFF_TEXTS.onlyTodayEditable);
      }
      const status = readStatus(req.body);
      await gateway.update('attendance', recordId, { status });
      logInfo('workbench.staff.attendance.updated', { record_id: recordId, status });
      return res.json({ success: true, recordId, status });
    } catch (error) {
      logError('workbench.staff.attendance.update.failed', { error: error.message });
      return res.status(error.statusCode || 502).json({ success: false, error: error.message });
    }
  });

  router.delete('/attendance/:recordId', requirePermission('attendance.write'), async (req, res) => {
    try {
      const recordId = String(req.params.recordId || '');
      const existing = await gateway.get('attendance', recordId);
      if (!existing) throw badRequest(STAFF_TEXTS.recordNotFound);
      const todayStart = shanghaiDayStart(shanghaiDayOf(Date.now()));
      if (mapAttendance(existing, attendanceFields()).date !== todayStart) {
        throw badRequest(STAFF_TEXTS.onlyTodayEditable);
      }
      await gateway.delete('attendance', recordId);
      logInfo('workbench.staff.attendance.deleted', { record_id: recordId });
      return res.json({ success: true });
    } catch (error) {
      logError('workbench.staff.attendance.delete.failed', { error: error.message });
      return res.status(error.statusCode || 502).json({ success: false, error: error.message });
    }
  });

  return router;
};

module.exports = { createWorkbenchStaffRoutes };
