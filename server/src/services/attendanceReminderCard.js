'use strict';

const { NOTIFICATION_EVENTS } = require('../config/notifications');
const { ATTENDANCE_CARD_TEXTS } = require('../config/workbenchStaff');

const titleOf = () => String(NOTIFICATION_EVENTS.attendance_clock_out_reminder?.title || '');

/**
 * 18:00 未下班提醒卡片（Card JSON 2.0）。
 *   · 未下班：正文 + 「下班」按钮（behaviors type=callback，value.action=attendance_clock_out）；
 *   · 已下班：同一张卡更新成结果，不再带按钮。
 */
const buildAttendanceClockOutCard = ({ text = '', staffRecordId = '', done = null, showButton = true } = {}) => {
  const elements = [
    { tag: 'markdown', content: '**' + titleOf() + '**' },
    { tag: 'markdown', content: String(text || '') },
  ];
  if (done) {
    elements.push({
      tag: 'markdown',
      content: ATTENDANCE_CARD_TEXTS.doneLine
        .replace('{time}', String(done.timeText || ''))
        .replace('{hours}', String(done.hours ?? '')),
    });
  } else if (showButton) {
    elements.push({
      tag: 'button',
      text: { tag: 'plain_text', content: ATTENDANCE_CARD_TEXTS.button },
      type: 'primary',
      width: 'fill',
      behaviors: [{ type: 'callback', value: { action: 'attendance_clock_out', staff_record_id: String(staffRecordId || '') } }],
    });
  }
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'fill' },
    body: { elements },
  };
};

module.exports = { buildAttendanceClockOutCard };
