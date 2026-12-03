/**
 * 采购「整批删除」（2026-12-03 业务负责人）：
 * 只在已报货卡上出现；点一下 → 读明细拿「共 N 双」→ 确认 → 同步删除 → 刷新列表。
 *
 * ⭐ 2026-12-03 提速那一刀（业务负责人真机：一次 15 秒，她连点了 3 次）：
 *   · 删除进行中**禁用全部删除按钮 + 盖一层遮罩**（不只是被点的那一个）；
 *   · 控制器自己用 `busy` 兜底：遮罩还没盖上的连点也**不再发请求**。
 *
 * 🔴 这里只做交互；守卫（本人 / 报货状态 / 未入库）与落表全在服务端
 * （`services/procurementDeleteService.js`）—— 页面**不是**安全边界。
 */
const fill = (template, values) => String(template || '').replace(/\{(\w+)\}/g, (match, key) => (
  Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
));

export const createDeleteController = ({ host, config, api, state, paint, toast, submittedCtl, modifyCtl }) => {
  let busy = false;

  /** 统一收口：禁用**所有**删除按钮 + 盖遮罩（成功/失败都要撤掉）。 */
  const setBusy = (on) => {
    busy = on;
    if (!host) return;
    for (const btn of host.querySelectorAll('[data-pr-delete-batch]')) {
      btn.disabled = on;
      if (!on) btn.textContent = config.texts.deleteBatch;
    }
    host.classList.toggle('pr-deleting', on);
    const existing = host.querySelector('[data-pr-delete-mask]');
    if (on && !existing) {
      const node = document.createElement('div');
      node.className = 'pr-delete-mask';
      node.setAttribute('data-pr-delete-mask', '');
      node.setAttribute('role', 'status');
      node.textContent = config.texts.deleteBusy;
      host.appendChild(node);
    } else if (!on && existing) {
      existing.remove();
    }
  };

  const remove = async (button) => {
    // 遮罩之前的连点也拦掉：一次只能有一个删除在飞。
    if (busy) return;
    const batchNo = String(button?.dataset?.prDeleteBatch || '');
    if (!batchNo) return;
    // 正在修改这一批 ⇒ 先别删（改到一半删掉，她的修改会落空）。
    const active = modifyCtl.active();
    if (active && String(active.batch_no || '') === batchNo) {
      return toast(config.texts.deleteModifyLocked);
    }
    // 确认文案要「共 N 双」⇒ 先把明细读回来；读不到就如实说，不盲删。
    const batch = await submittedCtl.ensureDetail(batchNo, { silent: true });
    if (!batch) return toast(config.texts.detailLoadFailed);
    const total = Number(batch.total_quantity) || 0;
    if (!window.confirm(fill(config.texts.deleteConfirm, { batchNo, total }))) return;

    setBusy(true);
    try {
      const result = await api.removeBatch({ batchNo });
      toast(result?.message || fill(config.texts.deleteDone, { batchNo }));
      state.submitted = (state.submitted || []).filter((row) => row.batch_no !== batchNo);
      state.submittedTotal = Math.max(0, Number(state.submittedTotal || 0) - 1);
      state.submittedExpanded?.delete?.(batchNo);
      paint();
      await submittedCtl.load();
    } catch (error) {
      // 服务端的人话原样给她（不能删 / 已入库 / 系统失败）。
      toast(error?.message || config.texts.deleteFailed);
    } finally {
      setBusy(false);
    }
  };
  return { remove };
};
