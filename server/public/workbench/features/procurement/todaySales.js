/** 「今日销售」日期筛选：只影响展示的补货卡，不改草稿/提交。 */
export const displayBodyOf = ({ todayOnly, replenishBody, mergedBody }) => {
  if (!todayOnly) return mergedBody();
  const today = replenishBody?.todayView || { groups: [], range: { days: 1 } };
  return {
    groups: (today.groups || []).map((group) => ({ ...group, source: 'replenish' })),
    range: today.range || { days: 1 },
  };
};

export const handleTodayClick = (event, { state, paint, refreshNumbers }) => {
  if (!event.target.closest('[data-pr-today]')) return false;
  state.todayOnly = !state.todayOnly;
  // 今日销售不绑定供应商；切回供应商 tab 时再按供应商筛选。
  if (state.todayOnly) state.supplierId = '';
  paint();
  refreshNumbers();
  return true;
};
