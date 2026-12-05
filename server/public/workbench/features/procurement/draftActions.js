/** 采购页底部草稿动作：手动保存 / 清空 / 提交前停自动保存。 */
import { computeTotals } from './store.js';

export const saveDraftFromClick = async ({ autoSave, host, config, toast }) => {
  const saved = await autoSave?.manualSave();
  if (saved?.empty) toast(config.texts.noSelection);
  else if (saved?.ok) toast(config.texts.draftSaved);
  else toast(saved?.error?.message || config.texts.draftSaveFailed);
};

export const clearDraftFromClick = async ({
  autoSave, api, store, draft, config, setDraft, paint, refreshNumbers, modifyActive, confirm = window.confirm,
}) => {
  if (modifyActive() || computeTotals(draft).total <= 0) return;
  if (!confirm(config.texts.clearDraftConfirm)) return;
  autoSave?.cancel();
  await autoSave?.whenIdle();
  await api.deleteDraft().catch(() => undefined);
  autoSave?.reset();
  store.clear();
  setDraft(store.ensure());
  paint();
  refreshNumbers();
};

export const beforeSubmit = async (autoSave) => {
  autoSave?.cancel();
  await autoSave?.whenIdle();
};

/** 提交 / 提交修改共用：校验 → 停自动保存 → 走原提交链路 → 成功后释放。 */
export const submitDraftFromClick = async ({
  autoSave, draft, validate, modify, submit, onError, onSuccess,
}) => {
  const error = validate(draft);
  if (error) { onError(error); return; }
  await beforeSubmit(autoSave);
  if (modify) {
    const changed = await modify(draft);
    if (changed.ok) onSuccess(true);
    return;
  }
  const result = await submit(draft);
  if (result.ok) onSuccess(false);
};
