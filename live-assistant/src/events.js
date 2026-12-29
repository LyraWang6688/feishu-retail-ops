'use strict';

/**
 * 评论事件：归一化 + 去重 + 本地 JSONL 落盘。
 * 入参字段兼容 1.3 采集器（u/c/t/userId/msgId/roomId/src）与离线回放字段（nickname/content/secUid/time）。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { toShanghaiIso } = require('./snapshot');
const { parseTimeMs } = require('./data');

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function normalizeEvent(raw, options = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('事件格式错误');
  const content = String(firstDefined(raw.content, raw.c, raw.comment_content, raw['评论内容']) ?? '').trim();
  if (!content) throw new Error('事件缺少评论内容');
  const now = options.now ?? Date.now();
  const parsedTime = parseTimeMs(firstDefined(raw.time, raw.t, raw.commentTime, raw['评论时间'], raw.timeMs));
  const timeMs = parsedTime === null ? now : parsedTime;
  const secUid = String(firstDefined(raw.secUid, raw.sec_uid, raw.userId, raw.user_id, raw['用户标识']) ?? '').trim();
  const nickname = String(firstDefined(raw.nickname, raw.u, raw['昵称']) ?? '').trim();
  const msgId = String(firstDefined(raw.msgId, raw.msg_id, raw['平台消息ID']) ?? '').trim();
  const roomId = String(firstDefined(raw.roomId, raw.room_id) ?? '').trim();
  const src = String(firstDefined(raw.src, raw.source, raw['数据来源']) ?? 'collector').trim();
  let eventId = msgId;
  if (!eventId) {
    const digest = crypto.createHash('sha256')
      .update([secUid || nickname, String(timeMs), content].join('|'))
      .digest('hex')
      .slice(0, 20);
    eventId = 'fallback:' + digest;
  }
  return {
    eventId,
    msgId: msgId || null,
    secUid: secUid || null,
    nickname: nickname || '观众',
    content,
    timeMs,
    time: toShanghaiIso(timeMs),
    roomId: roomId || null,
    src,
    receivedAt: toShanghaiIso(now),
  };
}

class EventStore {
  constructor({ file = null, maxMemory = 500 } = {}) {
    this.file = file;
    this.maxMemory = Math.max(10, Number(maxMemory) || 500);
    this.events = [];
    this.seen = new Set();
    this.seq = 0;
    this.total = 0;
    if (this.file) this._load();
  }

  _load() {
    try {
      const lines = fs.readFileSync(this.file, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (!event || !event.eventId) continue;
        if (this.seen.has(event.eventId)) continue;
        this.seen.add(event.eventId);
        this.total += 1;
        if (typeof event.seq === 'number' && event.seq > this.seq) this.seq = event.seq;
        this.events.push(event);
      }
      if (this.events.length > this.maxMemory) {
        this.events = this.events.slice(-this.maxMemory);
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  has(eventId) {
    return this.seen.has(eventId);
  }

  /** 返回 { stored, duplicate, event }。重复（同一平台 msgId）不再落盘。 */
  append(event) {
    if (this.seen.has(event.eventId)) return { stored: false, duplicate: true };
    const seq = ++this.seq;
    const stored = Object.assign({}, event, { seq });
    if (this.file) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, JSON.stringify(stored) + '\n');
    }
    this.seen.add(stored.eventId);
    this.total += 1;
    this.events.push(stored);
    if (this.events.length > this.maxMemory) this.events.shift();
    return { stored: true, duplicate: false, event: stored };
  }

  recent(limit) {
    const n = Math.max(1, Number(limit) || 30);
    return this.events.slice(-n);
  }

  size() {
    return this.total;
  }
}

module.exports = { normalizeEvent, EventStore };
