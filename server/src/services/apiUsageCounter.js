'use strict';

/** 飞书 Bitable API 调用计数（读/写分开，按天落本地；2026-12-14）。 */
const fs = require('fs');
const path = require('path');
const DEFAULT_DIR = path.join(__dirname, '../../data/api_usage');
const READ_METHODS = new Set(['list', 'get', 'search']);
const WRITE_METHODS = new Set(['create', 'update', 'delete', 'batchCreate', 'batchUpdate', 'batchDelete']);

// 固定按上海时间（+8）分天，避免服务器 UTC 把 0 点后的调用算到前一天。
const dayOf = (ts) => {
  const d = new Date(Number(ts) + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

const createApiUsageCounter = ({ dir = DEFAULT_DIR, now = () => Date.now() } = {}) => {
  const state = { day: '', read: 0, write: 0 };
  let timer = null;
  const fileOf = (day) => path.join(dir, `${day}.json`);
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!state.day) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const file = fileOf(state.day);
      let previous = { read: 0, write: 0 };
      try { previous = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* first write */ }
      fs.writeFileSync(file, JSON.stringify({
        read: Number(previous.read || 0) + state.read,
        write: Number(previous.write || 0) + state.write,
        updatedAt: new Date(now()).toISOString(),
      }));
      state.read = 0; state.write = 0;
    } catch (_) { state.read = 0; state.write = 0; }
  };
  const roll = () => {
    const day = dayOf(now());
    if (day === state.day) return;
    flush();
    state.day = day;
  };
  const bump = (kind) => {
    roll();
    if (kind === 'write') state.write += 1; else state.read += 1;
    if (!timer) timer = setTimeout(flush, 3000);
    if (timer.unref) timer.unref();
  };
  const snapshot = () => ({ day: state.day || dayOf(now()), read: state.read, write: state.write });
  return { bump, flush, snapshot };
};

const counter = createApiUsageCounter();
const wrapped = new WeakSet();
const wrapMethod = (obj, name, kind) => {
  const original = obj && obj[name];
  if (typeof original !== 'function') return;
  try {
    obj[name] = function counted(...args) {
      counter.bump(kind);
      return original.apply(this, args);
    };
  } catch (_) { /* 只读对象：不计数也不能影响业务 */ }
};
const instrumentClient = (client) => {
  if (!client || typeof client !== 'object' || wrapped.has(client)) return client;
  const bitable = client.bitable;
  if (!bitable || typeof bitable !== 'object') return client;
  const record = bitable.appTableRecord;
  if (record) for (const name of [...READ_METHODS, ...WRITE_METHODS]) wrapMethod(record, name, READ_METHODS.has(name) ? 'read' : 'write');
  const field = bitable.appTableField;
  if (field) { wrapMethod(field, 'list', 'read'); wrapMethod(field, 'update', 'write'); }
  wrapped.add(client);
  return client;
};

module.exports = { createApiUsageCounter, instrumentClient, counter, READ_METHODS, WRITE_METHODS };