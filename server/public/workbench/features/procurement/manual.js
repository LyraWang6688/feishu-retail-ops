/** 采购扫码「不在列表里的货品」→ 手动添加卡 + 草稿登记。 */
import { scrollGroupBelowHeader, highlightGroup } from './search.js';

export const createManualController = ({
  host, state, config, remote,
  getDraft, getStore, setDraft, markDirty,
  activate, paint, refreshNumbers, toast,
}) => {
  const groups = () => state.manualGroups || [];
  const find = (recordId) => (state.bodies.replenish?.groups || []).find((item) => item.productRecordId === recordId)
    || (state.bodies.new?.groups || []).find((item) => item.productRecordId === recordId)
    || groups().find((item) => item.productRecordId === recordId);
  const merge = (list = []) => {
    const seen = new Set(list.map((group) => String(group.productRecordId)));
    return [...list, ...groups().filter((group) => !seen.has(String(group.productRecordId)))];
  };
  const ids = () => groups().map((group) => String(group.productRecordId));

  const add = async (recordId) => {
    const id = String(recordId || '').trim();
    if (!id) return false;
    const existing = find(id);
    if (existing) {
      state.supplierId = existing.supplierRecordId || '';
      await activate('suggested');
      scrollGroupBelowHeader(host, id);
      highlightGroup(host, id, config.scan?.highlightMs);
      return true;
    }
    try {
      const result = await remote.loadManualProduct(id);
      const group = result?.group;
      if (!group) throw new Error(config.texts.loadFailed);
      state.manualGroups = [...groups().filter((item) => item.productRecordId !== id), group];
      state.supplierId = group.supplierRecordId || '';
      if (state.bodies.replenish) {
        state.bodies.replenish = { ...state.bodies.replenish, groups: merge(state.bodies.replenish.groups || []) };
      }
      const draft = getDraft();
      const store = getStore();
      setDraft(markDirty(store.registerProduct(draft, {
        productRecordId: id, source: 'replenish',
        number: group.number, itemNo: group.itemNo, color: group.color,
        supplierRecordId: group.supplierRecordId, supplierName: group.supplierName,
      })));
      await activate('suggested');
      paint();
      refreshNumbers();
      scrollGroupBelowHeader(host, id);
      highlightGroup(host, id, config.scan?.highlightMs);
      return true;
    } catch (error) {
      toast(error?.message || config.texts.scanFailed);
      return false;
    }
  };

  const restore = async () => {
    const draft = getDraft();
    if (!draft || !state.bodies.replenish) return;
    const known = new Set([
      ...(state.bodies.replenish.groups || []),
      ...(state.bodies.new?.groups || []),
      ...groups(),
    ].map((group) => String(group.productRecordId)));
    const ids = Object.keys(draft.products || {}).filter((id) => !known.has(String(id)));
    for (const id of ids) {
      try {
        const result = await remote.loadManualProduct(id);
        if (result?.group) state.manualGroups = [...groups(), result.group];
      } catch (error) {
        // 已下架/类别缺失：保留草稿，由预览/提交校验兜底，不打断首屏。
      }
    }
    if (groups().length) {
      state.bodies.replenish = { ...state.bodies.replenish, groups: merge(state.bodies.replenish.groups || []) };
      paint();
    }
  };

  return { add, restore, merge, ids, find };
};