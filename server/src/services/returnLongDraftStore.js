'use strict';

/**
 * 退货长期草稿存储（跨天凑单）。
 *
 * 与扫码会话分开：一个 open_id 一行，字段：
 *   · return_draft：当前货品页的数量 / 金额 / 原因
 *   · multi_items：一单多货的待提交清单（按 chain 分）
 *
 * TTL 按天（默认 30 天），每次 update 都顺延续期；过期后 read 返回 null，
 * 下一次 update 从干净的一行开始（不把过期草稿带回来）。
 */
const path = require('path');
const { JsonTaskStore } = require('../infrastructure/jsonTaskStore');
const { RETURN_LONG_DRAFT } = require('../config/returnLongDraft');

const createReturnLongDraftStore = ({
  dir = RETURN_LONG_DRAFT.dir,
  ttlMs = RETURN_LONG_DRAFT.ttlMs,
  store: injectedStore,
  now = () => Date.now(),
} = {}) => {
  const store = injectedStore || new JsonTaskStore({ dir, idField: RETURN_LONG_DRAFT.idField });
  const idOf = (openId) => String(openId || '').trim();
  const expiresAtOf = (row) => {
    const value = Date.parse(String(row?.expires_at || ''));
    return Number.isFinite(value) ? value : 0;
  };
  const isExpired = (row) => Boolean(row) && expiresAtOf(row) > 0 && now() > expiresAtOf(row);

  const get = async (openId) => {
    const id = idOf(openId);
    if (!id) return null;
    const row = await store.get(id).catch(() => null);
    return row && !isExpired(row) ? row : null;
  };

  const update = async (openId, mutator) => {
    const id = idOf(openId);
    if (!id) return null;
    await store.createIfAbsent({
      [RETURN_LONG_DRAFT.idField]: id,
      return_draft: null,
      multi_items: {},
      expires_at: new Date(now() + ttlMs).toISOString(),
    });
    return store.update(id, (current) => {
      // 过期行不能把旧草稿带进新周期：从空字段开始（并显式清掉旧字段，
      // 因为 JsonTaskStore.update 会与 current 合并）。
      const expired = !current || isExpired(current);
      const base = expired
        ? { [RETURN_LONG_DRAFT.idField]: id, return_draft: null, multi_items: {} }
        : current;
      const patch = typeof mutator === 'function' ? mutator(base) : mutator;
      return {
        ...(expired ? { return_draft: null, multi_items: {} } : {}),
        ...(patch || {}),
        expires_at: new Date(now() + ttlMs).toISOString(),
      };
    });
  };

  const clearField = async (openId, field) => {
    const id = idOf(openId);
    if (!id || !field) return;
    const row = await store.get(id).catch(() => null);
    if (!row || isExpired(row)) return;
    await store.update(id, { [field]: null });
  };

  return { get, update, clearField, isExpired, dir: path.resolve(dir) };
};

module.exports = { createReturnLongDraftStore };
