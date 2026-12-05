import { computeTotals } from './store.js';
import { createAutoSave, hashSnapshot } from '../../core/autoSave.js';
import { draftSnapshotOf } from './draftSnapshot.js';
import { renderDraftStatus } from './draftStatus.js';

export const createProcurementDraftAutoSave = ({
  host, store, api, config, getDraft, setDraft, onStatus = () => {},
}) => {
  const saveSnapshot = async (snapshot, { keepalive = false, manual = false } = {}) => {
    if (computeTotals(snapshot).total <= 0) {
      // 全部退到 0：服务端也不能留一份旧草稿，否则下次会被恢复出来。
      await api.deleteDraft();
      const current = getDraft();
      setDraft(store.save({ ...current, savedAt: '', dirty: false }));
      return { savedAt: '' };
    }
    const result = await api.saveDraft(snapshot, { keepalive, source: manual ? 'manual' : 'auto' });
    const savedAt = String(result?.draft?.savedAt || new Date().toISOString());
    const current = getDraft();
    const clean = hashSnapshot(draftSnapshotOf(current)) === hashSnapshot(snapshot);
    setDraft(store.save({ ...current, savedAt, dirty: !clean }));
    return { savedAt, version: result?.draft?.version };
  };

  const handleStatus = (status, detail) => {
    renderDraftStatus(host, status, detail, config);
    onStatus(status, detail);
  };

  const autoSave = createAutoSave({
    snapshot: () => draftSnapshotOf(getDraft()),
    save: saveSnapshot,
    onStatus: handleStatus,
    debounceMs: config.autoSave.debounceMs,
    maxWaitMs: config.autoSave.maxWaitMs,
    retryBaseMs: config.autoSave.retryBaseMs,
    retryMaxMs: config.autoSave.retryMaxMs,
  });

  const manualSave = async () => {
    if (computeTotals(getDraft()).total <= 0) return { ok: false, empty: true };
    const button = host?.querySelector?.('[data-pr-save]');
    const original = button?.textContent || config.texts.saveDraft;
    if (button) { button.disabled = true; button.textContent = config.texts.draftSaving; }
    try {
      return await autoSave.flush({ force: true, retryOnError: false, manual: true });
    } finally {
      if (button) { button.disabled = false; button.textContent = original; }
    }
  };

  return {
    autoSave, manualSave,
    schedule: autoSave.schedule,
    cancel: autoSave.cancel,
    whenIdle: autoSave.whenIdle,
    reset: autoSave.reset,
    dispose: autoSave.dispose,
  };
};

/** 页面只调这一句：建控制器 + 首屏状态；减少 index.js 的接线行数。 */
export const startProcurementDraftAutoSave = (options) => {
  const autoSave = createProcurementDraftAutoSave(options);
  const draft = options.getDraft();
  renderDraftStatus(
    options.host,
    draft.dirty === true ? 'pending' : (draft.savedAt ? 'saved' : 'idle'),
    { savedAt: draft.savedAt },
    options.config,
  );
  // 上次没保存成功的本机改动：页面一开就补存，不用等她再改一次。
  if (draft.dirty === true) autoSave.schedule();
  return autoSave;
};

/** 所有改草稿的入口走这里：本地先存 + 通知自动保存。 */
export const createDraftMarker = ({ getStore, getAutoSave }) => (next) => {
  const saved = getStore().save({ ...next, dirty: true });
  getAutoSave()?.schedule();
  return saved;
};