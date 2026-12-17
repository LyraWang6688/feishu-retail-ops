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
  const imagesDir = options.imagesDir || path.join(path.dirname(file), 'notification_images');
  const retentionMs = (Number(options.imageRetentionDays) > 0 ? Number(options.imageRetentionDays) : WORKBENCH_NOTIFICATIONS.imageRetentionDays) * 24 * 60 * 60 * 1000;
  const safeImageName = (name) => String(name || 'image.png').replace(/[^\w.\u4e00-\u9fa5-]+/g, '_').slice(-120) || 'image.png';
  const imageDirOf = (itemId) => path.join(imagesDir, String(itemId));
  const removeImagesOf = (item) => {
    try { fs.rmSync(imageDirOf(item.id), { recursive: true, force: true }); } catch (_) { /* ignore */ }
  };
  const writeImages = (item, list) => {
    const dir = imageDirOf(item.id);
    fs.mkdirSync(dir, { recursive: true });
    const stored = [];
    for (const [index, image] of (Array.isArray(list) ? list : []).entries()) {
      if (!image || !Buffer.isBuffer(image.buffer)) continue;
      const name = safeImageName(image.name || ('image-' + (index + 1) + '.png'));
      const file = String(index + 1) + '-' + name;
      fs.writeFileSync(path.join(dir, file), image.buffer);
      stored.push({ name, file, addedAt: now() });
    }
    return stored;
  };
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
      batchNo: String(entry.batchNo || '').trim(),
      images: Array(),
      updatedAt: null,
      updateNote: '',
      readBy: [],
    };
    if (Array.isArray(entry.images) && entry.images.length) item.images = writeImages(item, entry.images);
    state.items.push(item);
    state.nextId = (state.nextId || 1) + 1;
    while (state.items.length > max) {
      const dropped = state.items.shift();
      if (dropped) removeImagesOf(dropped);
    }
    save(state);
    return item;
  };

  const purgeExpiredImages = () => {
    const state = load() || empty();
    const cutoff = now() - retentionMs;
    let changed = false;
    for (const item of state.items) {
      const kept = (item.images || []).filter((image) => Number(image.addedAt) >= cutoff);
      if (kept.length !== (item.images || []).length) {
        for (const image of (item.images || [])) {
          if (!kept.includes(image)) { try { fs.rmSync(path.join(imageDirOf(item.id), image.file), { force: true }); } catch (_) { /* ignore */ } }
        }
        item.images = kept;
        changed = true;
      }
    }
    if (changed) save(state);
  };
  /** 同一批次只保留一条通知：有则换图 + 更新文案，无则新建。 */
  const upsertBatchImages = ({ batchNo = '', images = [], title = '', text = '', note = '', level = 'info', toOpenId = '', toName = '' } = {}) => {
    const key = String(batchNo || '').trim();
    if (!key) return null;
    const state = load() || empty();
    let item = [...state.items].reverse().find((row) => String(row.batchNo || '') === key);
    if (!item) {
      item = {
        id: state.nextId || 1,
        ts: now(),
        level: WORKBENCH_NOTIFICATIONS.levels[level] ? level : 'info',
        title: String(title || '').slice(0, 120),
        text: String(text || '').slice(0, 2000),
        toOpenId: String(toOpenId || '').trim(),
        toName: String(toName || '').trim(),
        batchNo: key,
        images: Array(),
        updatedAt: null,
        updateNote: '',
        readBy: [],
      };
      state.nextId = item.id + 1;
      state.items.push(item);
      while (state.items.length > max) {
        const dropped = state.items.shift();
        if (dropped) removeImagesOf(dropped);
      }
    } else {
      if (title) item.title = String(title).slice(0, 120);
      if (text) item.text = String(text).slice(0, 2000);
      item.level = WORKBENCH_NOTIFICATIONS.levels[level] ? level : item.level;
    }
    item.updatedAt = now();
    item.updateNote = String(note || '').slice(0, 60);
    item.images = writeImages(item, images);
    save(state);
    return item;
  };
  /** 给同一批次的通知追加一张图（验收单）：保留原有采购单图片，并把接收人改为本次验收人。 */
  const appendBatchImage = ({ batchNo = '', name = '', buffer = null, note = '', toOpenId = null, toName = null } = {}) => {
    const key = String(batchNo || '').trim();
    if (!key || !Buffer.isBuffer(buffer)) return null;
    const state = load() || empty();
    const item = [...state.items].reverse().find((row) => String(row.batchNo || '') === key);
    if (!item) return null;
    // 验收完成后，这条通知归验收人；必须同时改 toOpenId + toName，否则旧接收人仍可按名字命中。
    if (toOpenId !== null) item.toOpenId = String(toOpenId || '').trim();
    if (toName !== null) item.toName = String(toName || '').trim();
    const dir = imageDirOf(item.id);
    fs.mkdirSync(dir, { recursive: true });
    const safe = safeImageName(name || 'image.png');
    const file = String((item.images || []).length + 1) + '-' + safe;
    fs.writeFileSync(path.join(dir, file), buffer);
    item.images = [...(item.images || []), { name: safe, file, addedAt: now() }];
    item.updatedAt = now();
    item.updateNote = String(note || '').slice(0, 60);
    save(state);
    return item;
  };

  const listFor = ({ openId = '', name = '', isSuperAdmin = false, limit = 50 } = {}) => {
    purgeExpiredImages();
    const state = load() || empty();
    const me = String(openId || '').trim();
    const myName = String(name || '').trim();
    const mine = (item) => (me && item.toOpenId === me) || (myName && item.toName === myName);
    const rows = state.items.filter((item) => (isSuperAdmin ? true : mine(item)));
    return rows.slice(-Math.max(1, Number(limit) || 50)).reverse();
  };

  const markRead = ({ openId = '', name = '', ids = [], all = false, isSuperAdmin = false } = {}) => {
    const me = String(openId || '').trim();
    const myName = String(name || '').trim();
    if (!me && !myName) return 0;
    const mine = (item) => (me && item.toOpenId === me) || (myName && item.toName === myName);
    const state = load() || empty();
    const wanted = Array.isArray(ids) ? new Set(ids.map(String)) : new Set();
    let changed = 0;
    for (const item of state.items) {
      if (!isSuperAdmin && !mine(item)) continue;
      if (!all && wanted.size && !wanted.has(String(item.id))) continue;
      const key = me || myName;
      if (!item.readBy.includes(key)) { item.readBy.push(key); changed += 1; }
    }
    if (changed) save(state);
    return changed;
  };

  /**
   * 2026-12-17（业务负责人）：手动清除通知 —— 真正删掉命中的通知及对应图片目录（不可恢复），不是隐藏。
   * 可见性/权限与 listFor / markRead 一致：普通用户只能清自己的；超级管理员能清当前可见的全部。
   * all: true ⇒ 清当前可见全部；否则只清 ids 命中的（空 ids 不去隐式清空）。
   */
  const clear = ({ openId = '', name = '', ids = [], all = false, isSuperAdmin = false } = {}) => {
    const me = String(openId || '').trim();
    const myName = String(name || '').trim();
    if (!me && !myName) return 0;
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(String));
    if (!all && !wanted.size) return 0;
    const mine = (item) => (me && item.toOpenId === me) || (myName && item.toName === myName);
    const state = load() || empty();
    const kept = [];
    let cleared = 0;
    for (const item of state.items) {
      if ((isSuperAdmin || mine(item)) && (all || wanted.has(String(item.id)))) {
        removeImagesOf(item);
        cleared += 1;
      } else {
        kept.push(item);
      }
    }
    if (cleared) {
      state.items = kept;
      save(state);
    }
    return cleared;
  };

  const unreadCount = ({ openId = '', name = '', isSuperAdmin = false } = {}) => listFor({ openId, name, isSuperAdmin, limit: max })
    .filter((item) => !item.readBy.includes(String(openId || name || '').trim())).length;

  const getById = (id) => {
    const state = load() || empty();
    return state.items.find((row) => String(row.id) === String(id)) || null;
  };

  return { add, listFor, getById, markRead, clear, unreadCount, upsertBatchImages, appendBatchImage, purgeExpiredImages, imageDirOf, file };
};

let shared = null;
const getSharedWorkbenchNotificationService = () => {
  if (!shared) shared = createWorkbenchNotificationService();
  return shared;
};

module.exports = { createWorkbenchNotificationService, getSharedWorkbenchNotificationService };
