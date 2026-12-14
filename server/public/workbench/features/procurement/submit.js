/**
 * 底部提交条 + 提交动作：**点提交只发 1 次 POST**（提交中禁用；连点无效）。
 *
 * · 提交前 0 写请求（两个只读 GET 之外没有任何请求）；
 * · 成功：清空草稿（换一把新 submitKey）+ 显示**服务端返回的统一 toast 文案**（`config/submitToast.js` 唯一真源）；
 * · 失败：人话提示 + **草稿保留**（她刷新/重进还在）；
 * · 服务端幂等：同一个 `submitKey` 重复提交只写一次（页面这里再保证"只发一次"）。
 */
import { buildItems, computeTotals } from './store.js';
import { fill } from './render.js';

export const setSubmitButtonState = (root, { disabled = false, text = '' } = {}) => {
  const button = root?.querySelector?.('[data-pr-submit]');
  if (!button) return;
  button.disabled = disabled;
  if (text) button.textContent = text;
};

export const createSubmitController = ({ config, api, getStore, getCost = () => 0 }) => {
  let busy = false;
  let toastTimer = null;

  const toast = (root, text) => {
    const node = root.querySelector('[data-pr-toast]');
    if (!node) return;
    node.textContent = String(text || '');
    node.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), 3200);
  };

  const renderBottom = (root, draft, { canClear = true } = {}) => {
    const totals = computeTotals(draft);
    const total = root.querySelector('[data-pr-total]');
    const breakdown = root.querySelector('[data-pr-breakdown]');
    if (total) total.textContent = `${totals.total} ${config.units.pair}`;
    if (breakdown) {
      // 2026-12-14：底部显示预估金额 = Σ(勾选数量 × 货品成本)，随勾选实时更新。
      let estimated = 0;
      for (const product of Object.values(draft?.products || {})) {
        const unitCost = Number(getCost(product?.productRecordId)) || 0;
        for (const quantity of Object.values(product?.entries || {})) {
          const count = Number(quantity);
          if (Number.isFinite(count) && count > 0) estimated += count * unitCost;
        }
      }
      breakdown.textContent = fill(config.units.estimatedCost || config.units.pickedBreakdown, {
        amount: '¥' + estimated.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        replenish: totals.replenish, newProducts: totals.newProducts,
      });
    }
    const clear = root.querySelector('[data-pr-clear]');
    if (clear) clear.hidden = !canClear || totals.total <= 0;
    const save = root.querySelector('[data-pr-save]');
    if (save) save.disabled = totals.total <= 0;
  };

  const setBusy = (root, value) => {
    busy = value;
    setSubmitButtonState(root, { disabled: value, text: value ? config.texts.submitting : config.texts.submit });
    const clear = root.querySelector('[data-pr-clear]');
    if (clear) clear.disabled = value;
    const save = root.querySelector('[data-pr-save]');
    if (save) save.disabled = value;
  };

  /**
   * @returns {Promise<{ok:boolean, cleared?:boolean, error?:string}>}
   */
  const submit = async (root, draft) => {
    if (busy) return { ok: false, error: '' };
    const items = buildItems(draft);
    if (!items.length) {
      toast(root, config.texts.noSelection);
      return { ok: false, error: '' };
    }
    setBusy(root, true);
    try {
      const response = await api.submit({ submitKey: draft.submitKey, items });
      // 成功就删掉服务端草稿；删失败不回滚已提交的采购，只保留 TTL 兜底。
      await api.deleteDraft().catch(() => undefined);
      // 成功才清空（并换一把新 submitKey ⇒ 下一单不会被这一单吸收）
      const store = getStore();
      store.clear();
      store.rotateSubmitKey(store.ensure());
      // ⭐ 2026-11-08（A 方案）：成功回执统一走「工作台 + shared/toast.js」——
      //   服务端用 `submitToastUrl()` 返回 redirect_url；这里清完草稿就跳过去，由工作台顶部弹统一 toast。
      if (response?.redirect_url) {
        window.location.assign(response.redirect_url);
        return { ok: true, cleared: true, redirected: true };
      }
      // 兜底（旧服务端没给 redirect_url）：留在本页用本地 toast 显示服务端文案
      if (response?.message) toast(root, response.message);
      return { ok: true, cleared: true };
    } catch (error) {
      toast(root, error?.message || config.texts.submitFailed);
      return { ok: false, error: String(error?.message || config.texts.submitFailed) };
    } finally {
      setBusy(root, false);
    }
  };

  return { renderBottom, submit, toast };
};


/** 采购货品成本映射（预估金额用）：recordId → 成本。 */
export const costMapOf = (groups = []) => new Map((groups || []).map((group) => (
  [String(group?.productRecordId || ''), Number(group?.cost) || 0]
)));
