/**
 * 采购「整批删除」（2026-12-03 业务负责人）：
 * 只在已报货卡上出现；点一下 → 读明细拿「共 N 双」→ 确认 → 同步删除 → 刷新列表。
 *
 * 🔴 这里只做交互；守卫（本人 / 报货状态 / 未入库）与落表全在服务端
 * （`services/procurementDeleteService.js`）—— 页面**不是**安全边界。
 */
const fill = (template, values) => String(template || '').replace(/\{(\w+)\}/g, (match, key) => (
  Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
));

export const createDeleteController = ({ config, api, state, paint, toast, submittedCtl, modifyCtl }) => {
  const remove = async (button) => {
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

    button.disabled = true;
    button.textContent = config.texts.deleteBusy;
    try {
      const result = await api.removeBatch({ batchNo });
      toast(result?.message || fill(config.texts.deleteDone, { batchNo }));
      state.submitted = (state.submitted || []).filter((row) => row.batch_no !== batchNo);
      state.submittedTotal = Math.max(0, Number(state.submittedTotal || 0) - 1);
      state.submittedExpanded?.delete?.(batchNo);
      paint();
      await submittedCtl.load();
    } catch (error) {
      // 服务端的人话原样给她（不能删 / 已入库 / 系统失败）；失败时按钮恢复可点。
      toast(error?.message || config.texts.deleteFailed);
      button.disabled = false;
      button.textContent = config.texts.deleteBatch;
    }
  };
  return { remove };
};
