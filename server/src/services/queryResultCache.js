'use strict';

/**
 * 只读分析页的查询 last-good（#1707 P0）。
 * 正常永远用新结果；只有瞬时/超时且手上有上次成功结果时，返回上次结果 + stale。
 * 只读缓存，不改变任何写入口；进程内 LRU，重启即空。
 */
const { logWarn } = require('../utils/logger');

const MAX_ENTRIES = 80;
const store = new Map();

const get = (key) => {
  const hit = store.get(key);
  if (!hit) return null;
  store.delete(key);
  store.set(key, hit);
  return hit;
};

const set = (key, data, at = Date.now()) => {
  store.delete(key);
  store.set(key, { data, at });
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value);
};

const withLastGood = async ({ key, load, policy, now = () => Date.now() } = {}) => {
  if (typeof load !== 'function') throw new Error('queryResultCache.withLastGood requires load');
  try {
    const data = await load();
    set(String(key), data, now());
    return data;
  } catch (error) {
    const transient = policy?.isTransientReadError?.(error) ?? false;
    if (!transient) throw error;
    const hit = get(String(key));
    if (!hit) throw error;
    logWarn('query_snapshot.stale_used', {
      key: String(key), stale_at: new Date(hit.at).toISOString(),
      error: String(error?.message || '').slice(0, 200),
    });
    return { ...hit.data, stale: true, stale_at: new Date(hit.at).toISOString() };
  }
};

const reset = () => store.clear();

module.exports = { withLastGood, reset, _store: store };