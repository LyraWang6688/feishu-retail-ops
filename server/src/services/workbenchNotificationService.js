'use strict';

/**
 * 工作台站内通知箱（2026-12-13）。
 *
 * 规则（业务负责人口径）：
 *   · 通知按人归属：普通用户只看自己的；
 *   · 花名册角色含「超级管理员」的人可看全部；
 *   · 不读飞书、不消耗额度（写本地 JSON，原子写盘）；
 *   · 上限 500 条，自动淘汰最旧。
 */
const fs = require('fs');
const path = require('path');
const { WORKBENCH_NOTIFICATIONS } = require('../config/workbenchNotifications');

const DATA_DIR = path.join(__dirname, '../../data');
const FILE = path.join(DATA_DIR, 'workbench_notifications.json');

const empty = () => ({ nextId: 1, items: [] });
const createWorkbenchNotificationService = (options = {}) => {
  const now = options.now || Date.now;
  const max = options.maxEntries || WORKBENCH_NOTIFICATIONS.maxEntries;
  const file = options.file || FILE;
  const load = options.load || (() => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return empty(); }
  });
  const save = options.save || ((state) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  });

  const add = (entry = {}) => {
    const state = load() || empty();
    const item = {
      id: state.nextId || 1,
      ts: Number(entry.ts) || now(),
      level: WORKBENCH_NOTIFICATIONS.levels[entry.level] ? entry.level : 'info',
      title: String(entry.title || '').slice(0, 120),
      text: String(entry.text || '').slice(0, 2000),
      toOpenId: String(entry.toOpenId || '').trim(),
      toName: String(entry.toName || '').trim(),
      readBy: [],
    };
    state.items.push(item);
    state.nextId = (state.nextId || 1) + 1;
    while (state.items.length > max) state.items.shift();
    save(state);
    return item;
  };

  const listFor = ({ openId = '', name = '', isSuperAdmin = false, limit = 50 } = {}) => {
    const state = load() || empty();
    const me = String(openId || '').trim();
    const myName = String(name || '').trim();
    const mine = (item) => (me && item.toOpenId === me) || (myName && item.toName === myName);
    const rows = state.items.filter((item) => (isSuperAdmin ? true : mine(item)));
    return rows.slice(-Math.max(1, Number(limit) || 50)).reverse();
  };

  const markRead = ({ openId = '', name = '', ids = [], all = false } = {}) => {
    const me = String(openId || '').trim();
    const myName = String(name || '').trim();
    if (!me && !myName) return 0;
    const mine = (item) => (me && item.toOpenId === me) || (myName && item.toName === myName);
    const state = load() || empty();
    const wanted = Array.isArray(ids) ? new Set(ids.map(String)) : new Set();
    let changed = 0;
    for (const item of state.items) {
      if (!mine(item)) continue;
      if (!all && wanted.size && !wanted.has(String(item.id))) continue;
      const key = me || myName;
      if (!item.readBy.includes(key)) { item.readBy.push(key); changed += 1; }
    }
    if (changed) save(state);
    return changed;
  };

  const unreadCount = ({ openId = '', name = '', isSuperAdmin = false } = {}) => listFor({ openId, name, isSuperAdmin, limit: max })
    .filter((item) => !item.readBy.includes(String(openId || name || '').trim())).length;

  return { add, listFor, markRead, unreadCount, file };
};

let shared = null;
const getSharedWorkbenchNotificationService = () => {
  if (!shared) shared = createWorkbenchNotificationService();
  return shared;
};

module.exports = { createWorkbenchNotificationService, getSharedWorkbenchNotificationService };