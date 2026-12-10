import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { INVENTORY_LEDGER_PAGE as PAGE } from '../../config/inventoryLedger.js';
import { snapshotHtml } from './overview.js';

/**
 * 分析 tab ·「实时库存」卡（2026-12-10 业务负责人）：
 *   把原「库存分析 → 库存总览」里的 A 段「库存现状」搬出来单独成页。
 *
 * 口径：
 *   · 实时快照，**不受日期影响** ⇒ 不渲染日期栏，只留「刷新」；
 *   · 只请求 `parts=snapshot`（后端只读实时库存 + 货品索引，不白读流水）；
 *   · 读取失败给一句人话，不显示上次的旧数字当成本次结果（刷新时可保留并标注）。
 */
export function createInventorySnapshotModule() {
  const state = { host: null, data: null, loading: false, error: '', stale: false };

  const renderBody = () => {
    const body = state.host?.querySelector('[data-snapshot-body]');
    if (!body) return;
    if (state.loading && !state.data) {
      body.innerHTML = '<p class="ledger-empty">' + escapeHtml(PAGE.texts.overviewLoading) + '</p>';
      return;
    }
    if (state.error && !state.data) {
      body.innerHTML = '<p class="ledger-empty">' + escapeHtml(state.error) + '</p>';
      return;
    }
    body.innerHTML = (state.stale
      ? '<p class="ledger-hint" data-snapshot-stale>' + escapeHtml(PAGE.texts.stale) + '</p>'
      : '') + snapshotHtml(state.data?.snapshot || {}, { head: false });
  };

  const setBusy = (busy) => {
    const button = state.host?.querySelector('[data-snapshot-refresh]');
    if (!button) return;
    button.disabled = busy;
    button.textContent = busy ? PAGE.texts.refreshing : PAGE.texts.snapshotRefresh;
  };

  const load = async () => {
    if (!state.host) return;
    state.loading = true;
    state.stale = Boolean(state.data);
    state.error = '';
    setBusy(true);
    renderBody();
    try {
      const data = await api.get(PAGE.overviewApi + '?parts=snapshot');
      state.data = data;
      state.error = '';
      state.stale = false;
    } catch (error) {
      state.error = PAGE.texts.snapshotLoadFailed;
      // 有旧数据就留着并标注「上一次结果」，不把数字清空造成"库存归零"的错觉。
      if (!state.data) state.data = null;
    } finally {
      state.loading = false;
      setBusy(false);
      renderBody();
    }
  };

  return {
    mount(container) {
      if (!container) return;
      state.host = container;
      state.data = null;
      state.error = '';
      state.stale = false;
      container.innerHTML = '<div class="ledger-page" data-inventory-snapshot-page>'
        + '<div class="ledger-page-head"><h2>' + escapeHtml(PAGE.texts.snapshotPageTitle) + '</h2>'
        // 2026-12-10（业务负责人）：去掉「实时快照，不受上方日期影响」这句；
        //   刷新做成和标题同字号的文字按钮（不要带边框的大按钮）。
        + '<button class="ledger-refresh-text" type="button" data-snapshot-refresh>' + escapeHtml(PAGE.texts.snapshotRefresh) + '</button></div>'
        + '<div data-snapshot-body></div></div>';
      container.querySelector('[data-snapshot-refresh]')?.addEventListener('click', () => { void load(); });
      void load();
    },
  };
}
