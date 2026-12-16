/**
 * 采购页供应商筛选：纯视图层，只影响「显示哪些货品卡」和「顶部统计怎么算」。
 * 草稿 / 数量 / 提交 payload 一律不经过这里。
 */
import { escapeHtml } from '../../core/formatters.js';

const UNASSIGNED = '__unassigned__';

const keyOf = (group) => String(group?.supplierRecordId || '').trim() || UNASSIGNED;

export const supplierOptions = (groups = [], config = {}) => {
  const seen = new Map();
  for (const group of groups || []) {
    const key = keyOf(group);
    if (seen.has(key)) continue;
    const stock = Number.isFinite(group?.supplierStock) ? group.supplierStock : null;
    seen.set(key, {
      key,
      label: key === UNASSIGNED
        ? String(config.texts?.supplierUnassigned || '')
        : String(group?.supplierName || config.texts?.supplierUnassigned || ''),
      stock,
    });
  }
  // 2026-12-16：供应商 tab 按「供应商管理.库存」从大到小；相同保持首次出现顺序；无库存最后。
  return [...seen.values()].sort((left, right) => {
    if (left.stock === right.stock) return 0;
    if (left.stock === null) return 1;
    if (right.stock === null) return -1;
    return right.stock - left.stock;
  });
};

export const firstSupplierKey = (groups = [], config = {}) => supplierOptions(groups, config)[0]?.key || '';

export const supplierTabsHtml = (groups, active, config, options = {}) => {
  const suppliers = supplierOptions(groups, config);
  const todayActive = options.todayActive === true;
  const tabs = suppliers.map((item) => {
    const selected = item.key === active;
    return '<button type="button" class="pr-supplier-tab' + (selected ? ' active' : '')
      + '" data-pr-supplier="' + escapeHtml(item.key) + '" aria-selected="' + selected + '">'
      + escapeHtml(item.label) + '</button>';
  }).join('');
  // 「今日销售」是日期筛选 tab，放在原「供应商」文字的位置；供应商按钮继续按供应商筛选。
  return '<div class="pr-supplier-filter" role="tablist" aria-label="' + escapeHtml(String(config.texts?.todaySales || '')) + '">'
    + '<div class="pr-supplier-tabs">'
    + '<button type="button" class="pr-supplier-tab pr-today-tab' + (todayActive ? ' active' : '')
    + '" data-pr-today aria-selected="' + todayActive + '">' + escapeHtml(String(config.texts?.todaySales || '')) + '</button>'
    + tabs + '</div></div>';
};

export const filterGroups = (groups = [], active = '') => (
  groups.filter((group) => keyOf(group) === active)
);

export const filteredStats = (tab, groups = [], config = {}) => {
  if (tab === 'new') return { productCount: groups.length };
  const defs = config.stats?.replenish || [];
  const stats = {};
  for (const def of defs) {
    if (def.key === 'productCount') stats[def.key] = groups.length;
    else if (def.key === 'notArrived') stats[def.key] = groups.reduce((sum, group) => sum + (Number(group.notArrivedTotal) || 0), 0);
    else if (def.key === 'prepaidPending') stats[def.key] = groups.reduce((sum, group) => sum + (Number(group.prepaidTotal) || 0), 0);
    else stats[def.key] = groups.reduce((sum, group) => sum + (Number(group.spotTotal) || 0), 0);
  }
  return stats;
};

const searchMatch = (group, query) => {
  const text = String(query || '').trim().toLowerCase();
  if (!text) return true;
  return String(group?.itemNo || '').toLowerCase().includes(text);
};

export const supplierFilteredBody = (tab, body, active, config, search = '', options = {}) => {
  const groups = body?.groups || [];
  // 今日销售是纯日期筛选：不按供应商过滤，显示当天所有供应商。
  if (options.allSuppliers) {
    const visible = groups.filter((group) => searchMatch(group, search));
    return {
      body: { ...body, groups: visible, stats: filteredStats(tab, groups, config) },
      groups,
      visible,
      supplierKey: '',
    };
  }
  const supplierKey = active || firstSupplierKey(groups, config);
  const supplierGroups = filterGroups(groups, supplierKey);
  const visible = supplierGroups.filter((group) => searchMatch(group, search));
  return {
    body: { ...body, groups: visible, stats: filteredStats(tab, supplierGroups, config) },
    groups,
    visible,
    supplierKey,
  };
};
