'use strict';

const { StaffDirectoryService } = require('./staffDirectoryService');
const { clockOutToday } = require('./attendanceClockService');
const { buildAttendanceClockOutCard } = require('./attendanceReminderCard');
const { reminderCardOf, forgetReminderCard } = require('./attendanceReminderCardStore');
const { createDefaultNotificationService } = require('./notificationService');
const { STAFF_TEXTS, ATTENDANCE_CARD_TEXTS } = require('../config/workbenchStaff');
const { shanghaiDayOf, shanghaiDateTimeText } = require('../utils/shanghaiDay');
const { logInfo, logWarn } = require('../utils/logger');

const toast = (type, content) => ({ type, content: String(content || '') });

/** 飞书卡片「下班」按钮：只处理被考勤人本人。 */
const createAttendanceCardActionService = ({ gateway, notifications } = {}) => {
  if (!gateway) throw new Error('AttendanceCardActionService requires gateway');
  const notify = notifications || createDefaultNotificationService();

  const handle = async ({ openId, staffRecordId: expectedStaffRecordId = '' } = {}) => {
    const id = String(openId || '').trim();
    if (!id) return { ok: false, toast: toast('error', ATTENDANCE_CARD_TEXTS.noActor) };
    const now = Date.now();
    const date = shanghaiDayOf(now);
    const cardId = reminderCardOf({ openId: id, date });
    const updateCard = async (card) => {
      if (!cardId) return false;
      try {
        const updated = await notify.update('attendance_clock_out_reminder', cardId, { card });
        if (updated?.ok) { forgetReminderCard({ openId: id, date }); return true; }
        logWarn('attendance.card.update.failed', { open_id: id, reason: updated?.reason || 'unknown' });
      } catch (error) {
        logWarn('attendance.card.update.failed', { open_id: id, error: String(error?.message || error) });
      }
      return false;
    };
    const fail = async (message, type = 'info') => {
      await updateCard(buildAttendanceClockOutCard({ text: message, showButton: false }));
      return { ok: false, toast: toast(type, message) };
    };

    const directory = new StaffDirectoryService({ gateway });
    const staff = await directory.findActor(id);
    if (!staff || !staff.active) return fail(STAFF_TEXTS.forbidden, 'error');
    if (!staff.attend) return fail(STAFF_TEXTS.staffNotAttending, 'error');
    if (expectedStaffRecordId && staff.recordId !== String(expectedStaffRecordId)) {
      return fail(ATTENDANCE_CARD_TEXTS.notYours, 'error');
    }

    const result = await clockOutToday({ gateway, staffRecordId: staff.recordId, now });
    if (!result.ok) {
      const content = result.reason === 'old_open'
        ? STAFF_TEXTS.oldOpenAttendance
        : (result.reason === 'bad_time' ? STAFF_TEXTS.badTime : STAFF_TEXTS.noOpenAttendance);
      return fail(content);
    }

    const timeText = shanghaiDateTimeText(now).slice(11);
    await updateCard(buildAttendanceClockOutCard({
      text: ATTENDANCE_CARD_TEXTS.doneText,
      done: { timeText, hours: result.hours },
    }));

    logInfo('attendance.card.clock.out', {
      record_id: result.recordId, staff_record_id: staff.recordId, hours: result.hours,
    });
    return {
      ok: true,
      toast: toast('success', ATTENDANCE_CARD_TEXTS.success
        .replace('{time}', timeText)
        .replace('{hours}', String(result.hours))),
    };
  };

  return { handle };
};

module.exports = { createAttendanceCardActionService };
