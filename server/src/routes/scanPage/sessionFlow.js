'use strict';

/**
 * 扫码页「会话 / 后台 / 幂等」（拆分第 3 刀，从 `routes/scanPage/index.js` 搬出，**只搬不改**）：
 *   · 多货品「还没开放提交的那一单」的暂存：读 / 写 / 清（**退货走 30 天长期草稿**；其他链仍走引擎会话）
 *   · 「后台那一跑」的排程（幂等键原样透传）
 *
 * 存储/后台件由调用方注入（`writeService` / `multiItemOrderConfig` / `purchaseBackground`），
 * 本文件不 new 任何东西、不碰业务表。
 */

/** 多货品暂存（与引擎同一容器、不同键 ⇒ 不会互相覆盖）。 */
const createMultiItemPending = ({ writeService, multiItemOrderConfig, returnDraftStore = null }) => {
  const multiItemPendingKey = (chain) => `${String(chain || '')}:pending`;
  const longStoreFor = (chain) => (chain === 'return' ? returnDraftStore : null);

  const readMultiItemPending = async (openId, chain) => {
    const longStore = longStoreFor(chain);
    if (longStore) {
      const row = await longStore.get(openId).catch(() => null);
      const entry = row?.multi_items?.[multiItemPendingKey(chain)] || {};
      return {
        orderKey: String(entry.orderKey || ''),
        items: Array.isArray(entry.items) ? entry.items : [],
      };
    }
    if (!writeService || !writeService.sessions || !openId) return { orderKey: '', items: [] };
    const { store, idOf } = writeService.sessions;
    if (!store || typeof store.get !== 'function' || typeof idOf !== 'function') return { orderKey: '', items: [] };
    const session = await store.get(idOf(openId)).catch(() => null);
    const block = (session || {})[multiItemOrderConfig.session.ordersField] || {};
    const entry = block[multiItemPendingKey(chain)] || {};
    return {
      orderKey: String(entry.orderKey || ''),
      items: Array.isArray(entry.items) ? entry.items : [],
    };
  };

  const writeMultiItemPending = async (openId, chain, { orderKey, items }) => {
    const longStore = longStoreFor(chain);
    if (longStore) {
      await longStore.update(openId, (current) => {
        const orders = { ...(current.multi_items || {}) };
        const key = multiItemPendingKey(chain);
        const next = { ...(orders[key] || {}), items: Array.isArray(items) ? items : [] };
        if (orderKey) next.orderKey = String(orderKey);
        orders[key] = next;
        return { multi_items: orders };
      });
      return;
    }
    if (!writeService || !writeService.sessions || !openId) return;
    const { store, idOf } = writeService.sessions;
    if (!store || typeof store.update !== 'function' || typeof idOf !== 'function') return;
    // ⚠️ 这一发**就是**一次写 ⇒ 会话还不存在时先建出来；`ensure` 是既有会话入口。
    if (typeof writeService.sessions.ensure === 'function') {
      await writeService.sessions.ensure(openId).catch(() => null);
    }
    const ordersField = multiItemOrderConfig.session.ordersField;
    await store.update(idOf(openId), (session) => {
      const orders = { ...((session || {})[ordersField] || {}) };
      const key = multiItemPendingKey(chain);
      const next = { ...(orders[key] || {}), items: Array.isArray(items) ? items : [] };
      // ⚠️ 只在**真的拿到** `orderKey` 时写它 —— 否则会把先前那份**抹掉** ✗
      if (orderKey) next.orderKey = String(orderKey);
      orders[key] = next;
      return { [ordersField]: orders };
    });
  };

  /** 清掉那一段暂存（提交走掉 / 这一单结束时叫）—— 不留残留，免得下一单看见上一单的 ✓。 */
  const clearMultiItemPending = async (openId, chain) => {
    const longStore = longStoreFor(chain);
    if (longStore) {
      const row = await longStore.get(openId).catch(() => null);
      if (!row) return;
      await longStore.update(openId, (current) => {
        const orders = { ...(current.multi_items || {}) };
        delete orders[multiItemPendingKey(chain)];
        return { multi_items: orders };
      });
      return;
    }
    if (!writeService || !writeService.sessions || !openId) return;
    const { store, idOf } = writeService.sessions;
    if (!store || typeof store.update !== 'function' || typeof idOf !== 'function') return;
    const ordersField = multiItemOrderConfig.session.ordersField;
    await store.update(idOf(openId), (session) => {
      const orders = { ...((session || {})[ordersField] || {}) };
      delete orders[multiItemPendingKey(chain)];
      return { [ordersField]: orders };
    });
  };

  return { multiItemPendingKey, readMultiItemPending, writeMultiItemPending, clearMultiItemPending };
};

/** 「后台那一跑」的排程（共用件登记在册；用例可以等它）。 */
const createPurchaseScheduler = ({ purchaseBackground }) => ({
  schedulePurchaseWrite: ({ chain, requestId, submitKey, context, restInput, jobMeta }) =>
    purchaseBackground.schedulePurchaseRest({
      chain,
      requestId,
      submitKey,
      context,
      restInput,
      // ⚠️ 旧调用方不带 `jobMeta` ⇒ 转发出去的参数形状**逐字不变**（既有 deepEqual 判据 ✓）
      ...(jobMeta === undefined ? {} : { jobMeta }),
    }),
});

/** 退货当前页草稿（数量 + 金额 + 原因）—— 默认走 30 天长期草稿；注入会话夹具时保持旧路径。 */
const createReturnDraft = ({ writeService, returnDraftStore = null } = {}) => {
  const FIELD = 'return_draft';
  const storeOf = () => writeService?.sessions || null;
  const readReturnDraft = async (openId) => {
    if (returnDraftStore) {
      const row = await returnDraftStore.get(openId).catch(() => null);
      const draft = row && row[FIELD];
      return draft && Number(draft.version) === 1 ? draft : null;
    }
    const sessions = storeOf();
    if (!sessions || !openId) return null;
    const { store, idOf } = sessions;
    if (!store || typeof store.get !== 'function' || typeof idOf !== 'function') return null;
    const session = await store.get(idOf(openId)).catch(() => null);
    const draft = session && session[FIELD];
    if (!draft || Number(draft.version) !== 1) return null;
    return draft;
  };
  const writeReturnDraft = async (openId, draft) => {
    const returnReason = String(draft?.return_reason || '').slice(0, 200);
    if (!draft || Number(draft.version) !== 1
      || !Array.isArray(draft.entries) || (!draft.entries.length && !returnReason.trim())) {
      await clearReturnDraft(openId);
      return null;
    }
    const amountSource = draft.amount_source === 'auto'
      ? 'auto'
      : (draft.amount_source === 'manual' || Number.isInteger(draft.amount_cents) ? 'manual' : 'auto');
    const value = {
      version: 1,
      product_record_id: String(draft.product_record_id || ''),
      entries: draft.entries,
      amount_cents: Number.isInteger(draft.amount_cents) ? draft.amount_cents : null,
      amount_source: amountSource,
      return_reason: returnReason,
      saved_at: new Date().toISOString(),
    };
    if (returnDraftStore) {
      await returnDraftStore.update(openId, () => ({ [FIELD]: value }));
      return value;
    }
    const sessions = storeOf();
    if (!sessions || !openId) return null;
    const { store, idOf } = sessions;
    if (!store || typeof store.update !== 'function' || typeof idOf !== 'function') return null;
    if (typeof sessions.ensure === 'function') await sessions.ensure(openId).catch(() => null);
    await store.update(idOf(openId), { [FIELD]: value });
    return value;
  };
  const clearReturnDraft = async (openId) => {
    if (returnDraftStore) {
      await returnDraftStore.clearField(openId, FIELD);
      return;
    }
    const sessions = storeOf();
    if (!sessions || !openId) return;
    const { store, idOf } = sessions;
    if (!store || typeof store.get !== 'function' || typeof store.update !== 'function' || typeof idOf !== 'function') return;
    const session = await store.get(idOf(openId)).catch(() => null);
    if (!session || !session[FIELD]) return;
    await store.update(idOf(openId), { [FIELD]: null });
  };
  return { readReturnDraft, writeReturnDraft, clearReturnDraft };
};

module.exports = { createMultiItemPending, createPurchaseScheduler, createReturnDraft };
