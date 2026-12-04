'use strict';

/**
 * 扫码页「货品」单条缓存（2026-12-04）。
 *
 * 为什么不是 configTableCache 的整表快照：线上 2026-12-04 的日志证实，
 * 每次「实时库存」变更都会让 product 整表快照失效；下一次扫码就整表读 728 条 × 38 字段，
 * 实测 15.6~40.7 秒。扫码只需要这一条货品，不需要整张表。
 *
 * 口径（三条）：
 *   · 只缓存按 record_id 读到的那一条；不缓存「没找到」（新品刚建档就要扫得到）；
 *   · TTL 短（默认 10 分钟）+ 货品记录变更时按 record_id 失效；
 *   · 容量有上限，满了先清过期、再淘汰最久没用到的（LRU 近似）。
 *
 * ⚠️ 库存变更不失效本缓存：这里存的是货品基础资料（编号/货号/颜色/单价/下架等），
 *    不存「实时库存状态」公式。库存变化由实时库存快照负责。
 * ⚠️ 返回值是同一个对象引用，调用方只读、不许改。
 */

const registry = new Set();

const createScanProductRecordCache = ({ ttlMs = 0, maxEntries = 1, now = Date.now, keyPrefix = '' } = {}) => {
  const store = new Map();
  const effectiveTtl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 0;
  const limit = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : 1;
  const enabled = effectiveTtl > 0;
  const keyOf = (recordId) => String(keyPrefix || '') + ':' + String(recordId || '');

  const evict = () => {
    if (store.size <= limit) return;
    const current = now();
    for (const [key, entry] of [...store.entries()]) {
      if (entry.expiresAt <= current) store.delete(key);
    }
    while (store.size > limit) {
      const oldest = store.keys().next();
      if (oldest.done) break;
      store.delete(oldest.value);
    }
  };

  const cache = {
    enabled,
    ttlMs: effectiveTtl,
    maxEntries: limit,

    get(recordId) {
      if (!enabled) return null;
      const key = keyOf(recordId);
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= now()) {
        store.delete(key);
        return null;
      }
      store.delete(key);
      store.set(key, entry);
      return entry.record;
    },

    set(recordId, record) {
      if (!enabled || !record) return;
      const key = keyOf(recordId);
      store.delete(key);
      store.set(key, { record, expiresAt: now() + effectiveTtl });
      evict();
    },

    invalidate(recordId) {
      if (!enabled) return false;
      if (recordId === undefined || recordId === null || recordId === '') {
        store.clear();
        return true;
      }
      return store.delete(keyOf(recordId));
    },

    clear() {
      store.clear();
    },

    size() {
      return store.size;
    },

    dispose() {
      store.clear();
      registry.delete(cache);
    },
  };

  registry.add(cache);
  return cache;
};

/**
 * 跨模块失效：larkEvents 收到「货品信息」记录变更时调它。
 * 没给 recordIds（事件缺字段）⇒ 清空全部；给了就只失效那几条。
 */
const invalidateScanProductRecordCache = (recordIds) => {
  const ids = Array.isArray(recordIds)
    ? recordIds.map((id) => String(id || '').trim()).filter(Boolean)
    : (recordIds === undefined || recordIds === null || recordIds === ''
      ? []
      : [String(recordIds).trim()].filter(Boolean));
  let hit = 0;
  for (const cache of [...registry]) {
    if (!ids.length) {
      cache.clear();
      hit += 1;
    } else {
      for (const id of ids) {
        if (cache.invalidate(id)) hit += 1;
      }
    }
  }
  return hit;
};

module.exports = {
  createScanProductRecordCache,
  invalidateScanProductRecordCache,
  registeredScanProductCacheCount: () => registry.size,
};
