'use strict';

/**
 * 人员身份映射（2026-12-14 v2）：按应用命名空间存 open_id，canonical = 花名册（数据应用）id。
 *
 *   canonical: { <staffId>: { data: <dataId>, agent: <agentId> } }
 *   apps:      { data: { <loginId>: <staffId> } }
 *
 * 旧格式 { <loginId>: <staffId> } 自动迁移为 v2。
 */
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '../../data/person_openid_map.json');
let cache = null;
const empty = () => ({ version: 2, apps: { data: {} }, canonical: {} });
const normalize = (value) => String(value || '').trim();
const load = () => {
  if (cache) return cache;
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { raw = {}; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
  if (raw.version === 2 && raw.canonical && raw.apps) { cache = raw; return cache; }
  const next = empty();
  for (const [from, to] of Object.entries(raw)) {
    const login = normalize(from); const staff = normalize(to);
    if (!login || !staff || login === staff) continue;
    next.apps.data[login] = staff;
    next.canonical[staff] = { ...(next.canonical[staff] || {}), data: staff, agent: login };
  }
  cache = next;
  return cache;
};
const persist = () => {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache));
    fs.renameSync(tmp, FILE);
  } catch (_) { /* 写盘失败不影响内存映射 */ }
};
const currentAppSource = () => {
  try {
    // eslint-disable-next-line global-require
    return require('./feishuAppRouter').getSharedAppRouter().currentSource();
  } catch (_) { return 'data'; }
};
const canonicalOf = (openId) => {
  const id = normalize(openId);
  if (!id) return '';
  const data = load();
  if (data.canonical[id]) return id;
  for (const [staff, namespaces] of Object.entries(data.canonical)) {
    if (Object.values(namespaces || {}).includes(id)) return staff;
  }
  for (const source of Object.keys(data.apps || {})) {
    const staff = data.apps[source]?.[id];
    if (staff) return staff;
  }
  return '';
};
/** 同一个人的所有已知 id（canonical + 各应用 + 原始）。 */
const idsOf = (openId) => {
  const id = normalize(openId);
  const out = new Set();
  if (!id) return out;
  out.add(id);
  const staff = canonicalOf(id);
  if (staff) { out.add(staff); const ns = load().canonical[staff] || {}; Object.values(ns).forEach((v) => out.add(normalize(v))); }
  return out;
};
/** 当前应用下应该写入的 id：data → 花名册 id；agent → 生产应用 id。 */
const resolve = (openId) => {
  const id = normalize(openId);
  if (!id) return id;
  const source = currentAppSource();
  const staff = canonicalOf(id);
  const ns = staff ? (load().canonical[staff] || {}) : {};
  if (ns[source]) return ns[source];
  if (source === 'data') return load().apps.data?.[id] || id;
  return id;
};
/**
 * 事件操作人（来自生产应用投递）在当前写表应用下是否能安全写入人员字段。
 *
 * · 有映射：当前应用命名空间里有值 ⇒ 可写；
 * · 无映射：事件 open_id 属于生产应用；当前写表也是生产应用（agent）时可直接用，
 *   切到备份应用（data）时无法翻译 ⇒ 不能写（飞书会 UserFieldConvFail 1254066）。
 */
const isEventOperatorWritable = (openId) => {
  const id = normalize(openId);
  if (!id) return false;
  const source = currentAppSource();
  const staff = canonicalOf(id);
  if (staff) {
    const ns = load().canonical[staff] || {};
    return Boolean(ns[source]);
  }
  return source === 'agent' && /^ou_[A-Za-z0-9]+$/i.test(id);
};
/** 学到一条映射：login（当前登录 id）→ staff（花名册 id）。 */
const remember = (loginOpenId, staffOpenId, source = 'data') => {
  const login = normalize(loginOpenId); const staff = normalize(staffOpenId);
  if (!login || !staff || login === staff) return false;
  const data = load();
  const src = String(source || 'data');
  data.apps[src] = data.apps[src] || {};
  if (data.apps[src][login] === staff) return false;
  data.apps[src][login] = staff;
  const ns = data.canonical[staff] || {};
  ns[src] = staff;
  if (src === 'data' && !ns.agent) ns.agent = login;
  data.canonical[staff] = ns;
  persist();
  return true;
};
module.exports = {
  remember, resolve, canonicalOf, idsOf, currentAppSource, isEventOperatorWritable, FILE,
};
