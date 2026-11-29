'use strict';

/**
 * 18:00 考勤提醒卡片 → openId + 日期 → CardKit card_id（进程内）。
 *
 * 卡片回调只带 open_message_id，不带 card_id；发送时把 card_id 记下来，
 * 点「下班」后用它把同一张卡更新成“已下班”。进程重启后映射丢失 ⇒ 卡片仍可点，
 * 只是不会原地更新（会走 toast / 日志）。
 */
const cards = new Map();
const keyOf = (openId, date) => String(openId || '').trim() + ':' + String(date || '').trim();

const rememberReminderCard = ({ openId, date, cardId } = {}) => {
  const key = keyOf(openId, date);
  if (!String(openId || '').trim() || !String(cardId || '').trim()) return;
  cards.set(key, String(cardId));
};

const reminderCardOf = ({ openId, date } = {}) => cards.get(keyOf(openId, date)) || '';

const forgetReminderCard = ({ openId, date } = {}) => {
  cards.delete(keyOf(openId, date));
};

module.exports = { rememberReminderCard, reminderCardOf, forgetReminderCard };
