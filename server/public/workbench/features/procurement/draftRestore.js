import { hasProducts } from './draftSnapshot.js';

/**
 * 恢复优先级：
 *   1. 本机有未保存修改（dirty）⇒ 本机；
 *   2. 服务端版本不是当前版本 ⇒ 删掉，本机/空；
 *   3. 服务端比本机新 ⇒ 服务端；
 *   4. 其余有本机用本机，没有本机用服务端。
 */
export const restoreProcurementDraft = async ({ store, api, config }) => {
  const local = store.load();
  let remote = null;
  try {
    remote = await api.loadDraft();
  } catch { /* 服务端读不到不阻塞页面：本机/空草稿兜底 */ }
  const server = remote?.draft;
  const serverVersionOk = Boolean(
    server?.snapshot && Number(server.snapshot.version) === Number(config.storage.version),
  );
  if (server && !serverVersionOk) {
    // 旧版服务端草稿不能再把“自动填 1 / 预订数”带回来。
    await api.deleteDraft().catch(() => undefined);
  }
  const localHas = hasProducts(local);
  if (localHas && (
    local.dirty === true
    || !serverVersionOk
    || !server
    || String(local.savedAt || '') >= String(server.savedAt || '')
  )) {
    return local;
  }
  if (serverVersionOk) {
    return store.save({
      ...server.snapshot,
      savedAt: server.savedAt || '',
      dirty: false,
    });
  }
  return local || store.ensure();
};