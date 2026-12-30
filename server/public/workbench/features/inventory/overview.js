import { escapeHtml } from '../../core/formatters.js';
import { INVENTORY_LEDGER_PAGE as PAGE } from '../../config/inventoryLedger.js';

/**
 * 库存总览渲染（纯函数，不碰状态）：
 *   B 段「库存变动」在上（吃页面日期栏），A 段「库存现状」在下（实时快照）。
 *
 * 业务标签（入库/出库/状态调整、当季/非当季、门盒/样品）全部来自接口，
 * 前端只负责排版与单位，不在这里另写一份中文口径。
 */
const T = PAGE.texts;

const fill = (text, values = {}) => Object.keys(values)
  .reduce((out, key) => out.split('{' + key + '}').join(String(values[key])), String(text || ''));
const num = (value) => Number(value || 0).toLocaleString('zh-CN');
const pct = (share) => {
  const rounded = Math.round(Number(share || 0) * 1000) / 10;
  return (Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)) + '%';
};
const pairsText = (value) => fill(T.pairsUnit, { n: num(value) });
const stylesText = (value) => fill(T.stylesUnit, { n: num(value) });

const changeGroupHtml = (group) => {
  const isState = group.key === 'state';
  const behaviors = Array.isArray(group.behaviors) ? group.behaviors : [];
  // 2026-12-10（业务负责人）：状态调整的每一行（转样品 / 转门盒…）也要**各自的双数**，
  //   不只是组头合计。状态调整流水是逐双写的（1 行 = 1 双），item.pairs 在服务层已按行数给。
  const items = behaviors.map((item) => '<li>'
    + '<span class="ledger-behavior-name" title="' + escapeHtml(item.name) + '">' + escapeHtml(item.name) + '</span>'
    + '<b>' + pairsText(item.pairs) + '</b>'
    + '</li>').join('');
  // 只显示双数，不要「· N 笔」。
  const headCount = pairsText(group.pairs);
  return '<div class="ledger-change-group" data-change-group="' + escapeHtml(group.key) + '">'
    + '<h3><span>' + escapeHtml(group.label) + '</span><small>' + headCount + '</small></h3>'
    + (items ? '<ul>' + items + '</ul>' : '<p class="ledger-empty-inline">—</p>')
    + (isState ? '<p class="ledger-group-note">' + escapeHtml(T.stateNoQuantity) + '</p>' : '')
    + '</div>';
};

const changeHtml = (change = {}) => {
  const groups = Array.isArray(change.groups) ? change.groups : [];
  const visible = groups.filter((group) => group.records > 0 || group.key !== 'unknown');
  const totalRecords = groups.reduce((sum, group) => sum + Number(group.records || 0), 0);
  const net = Number(change.net_pairs || 0);
  // 2026-12-10（业务负责人）：去掉「库存变动」标题与「统计区间 … 按库存流水创建时间」那行 ——
  //   tab 已经叫「变动分析」，这行是重复信息。
  const inboundPairs = Number(change.inbound && change.inbound.pairs) || 0;
  const outboundPairs = Number(change.outbound && change.outbound.pairs) || 0;
  return '<section class="ledger-section" data-overview-change>'
    // 2026-12-10（业务负责人）：三张数字卡换成公式（复用销售分析同一套 .formula-* 样式）。
    + '<div class="formula" data-overview-formula role="group" aria-label="' + escapeHtml(T.net) + ' = ' + escapeHtml(T.inbound) + ' − ' + escapeHtml(T.outbound) + '">'
    + '<div class="formula-row formula-labels"><span>' + escapeHtml(T.net) + '</span><em>=</em><span>' + escapeHtml(T.inbound) + '</span><em>−</em><span>' + escapeHtml(T.outbound) + '</span></div>'
    + '<div class="formula-row formula-amounts"><b class="' + (net < 0 ? 'is-negative' : '') + '">' + escapeHtml(pairsText(net)) + '</b><em>=</em><b>' + escapeHtml(pairsText(inboundPairs)) + '</b><em>−</em><b>' + escapeHtml(pairsText(outboundPairs)) + '</b></div>'
    + '</div>'
    + (totalRecords === 0
      ? '<p class="ledger-empty">' + escapeHtml(T.changeEmpty) + '</p>'
      : '<div class="ledger-change-groups">' + visible.map(changeGroupHtml).join('') + '</div>')
    + (Number(change.state_anomalies) > 0
      ? '<p class="ledger-footnote">' + escapeHtml(T.stateAnomaly) + '</p>'
      : '')
    + (change.truncated ? '<p class="ledger-footnote">' + escapeHtml(T.truncated) + '</p>' : '')
    + '</section>';
};

const barRows = (rows) => {
  const list = Array.isArray(rows) ? rows : [];
  const max = list.reduce((value, row) => Math.max(value, Number(row.pairs || 0)), 1);
  return list.map((row) => {
    const width = Math.max(2, Math.round((Number(row.pairs || 0) / max) * 100));
    return '<div class="ledger-bar-row">'
      + '<span class="ledger-bar-name" title="' + escapeHtml(row.name) + '">' + escapeHtml(row.name) + '</span>'
      + '<div class="ledger-bar"><i style="width:' + width + '%"></i></div>'
      + '<b class="ledger-bar-value">' + num(row.pairs)
      + '<small>' + pct(row.share) + ' · ' + escapeHtml(stylesText(row.styles)) + '</small></b>'
      + '</div>';
  }).join('');
};

const structureBlock = (title, rows) => '<div class="ledger-structure-block">'
  + '<h3>' + escapeHtml(title) + '</h3>'
  + (Array.isArray(rows) && rows.length ? barRows(rows) : '<p class="ledger-empty-inline">—</p>')
  + '</div>';

// 2026-12-28（业务负责人）：当季品类块改表格 — 品类 | 合计(双数·占比·款数) | 男/女（门盒 / 样品）。
//   性别列与状态标签都来自接口（性别=类别维度，状态=所属状态分桶），前端不另写一份口径。
const categoryTableHtml = (rows, states) => {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return '<p class="ledger-empty-inline">—</p>';
  const genders = Array.isArray(list[0] && list[0].genders) ? list[0].genders : [];
  const stateLabels = (Array.isArray(states) && states.length
    ? states.map((state) => state.label)
    : (genders[0] && Array.isArray(genders[0].states) ? genders[0].states.map((state) => state.label) : []))
    .join(T.categoryStatesSeparator);
  const head = '<tr><th scope="col">' + escapeHtml(T.categoryTitle) + '</th>'
    + '<th scope="col">' + escapeHtml(T.categoryTotalTitle) + '</th>'
    + genders.map((gender) => '<th scope="col">'
      + escapeHtml(fill(T.categoryGenderHeader, { name: gender.name, states: stateLabels })) + '</th>').join('')
    + '</tr>';
  const body = list.map((row) => {
    const rowGenders = Array.isArray(row.genders) ? row.genders : [];
    const cells = genders.map((gender, index) => {
      const current = rowGenders[index] || { pairs: 0, states: [] };
      const pairs = Number(current.pairs || 0);
      const stateText = (Array.isArray(current.states) ? current.states : [])
        .map((state) => num(state.pairs)).join(T.categoryStatesSeparator);
      return '<td class="ledger-gender-cell"><b>' + num(pairs) + '</b>'
        + (pairs ? '<small>' + escapeHtml(fill(T.categoryGenderStates, { states: stateText })) + '</small>' : '')
        + '</td>';
    }).join('');
    return '<tr>'
      + '<th scope="row">' + escapeHtml(row.name) + '</th>'
      + '<td class="ledger-category-total"><b>' + escapeHtml(pairsText(row.pairs)) + '</b>'
      + '<small>' + pct(row.share) + ' · ' + escapeHtml(stylesText(row.styles)) + '</small></td>'
      + cells
      + '</tr>';
  }).join('');
  return '<div class="ledger-category-table-wrap"><table class="ledger-category-table" data-category-table>'
    + '<thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>';
};

const categoryBlock = (title, rows, states) => '<div class="ledger-structure-block ledger-category-block">'
  + '<h3>' + escapeHtml(title) + '</h3>'
  + categoryTableHtml(rows, states)
  + '<a class="ledger-category-query" href="' + escapeHtml(T.categoryQueryUrl) + '" target="_blank" rel="noopener">'
  + escapeHtml(T.categoryQueryLabel) + '</a>'
  + '</div>';

const seasonCard = (season = {}) => '<div class="ledger-season-card" data-season="' + escapeHtml(season.key || '') + '">'
  + '<span>' + escapeHtml(season.label || '') + '</span>'
  + '<b>' + num(season.pairs) + '</b>'
  + '<small>' + escapeHtml(T.pairsWord + ' · ' + stylesText(season.styles)) + '</small>'
  + '</div>';

const stateCard = (state = {}, totalPairs = 0) => '<div class="ledger-state-card">'
  + '<span>' + escapeHtml(state.label || '') + '</span>'
  + '<b>' + num(state.pairs) + '</b>'
  + '<small>' + escapeHtml(T.pairsWord + ' · ' + pct(totalPairs ? Number(state.pairs || 0) / totalPairs : 0)) + '</small>'
  + '</div>';

const missingNote = (missing = {}) => {
  const parts = [];
  if (Number(missing.category_pairs) > 0) parts.push(fill(T.missingCategory, { n: num(missing.category_pairs) }));
  if (Number(missing.class_pairs) > 0) parts.push(fill(T.missingClass, { n: num(missing.class_pairs) }));
  if (Number(missing.supplier_pairs) > 0) parts.push(fill(T.missingSupplier, { n: num(missing.supplier_pairs) }));
  return parts.length ? '<p class="ledger-footnote">' + escapeHtml(fill(T.missingNote, { parts: parts.join(' · ') })) + '</p>' : '';
};

const snapshotHtml = (snapshot = {}, options = {}) => {
  const seasons = snapshot.seasons || {};
  const current = snapshot.current || {};
  const currentLabel = seasons.current && seasons.current.label ? seasons.current.label : '';
  const states = Array.isArray(current.states) ? current.states : [];
  const head = options.head === false ? '' : '<div class="ledger-section-head"><h2>' + escapeHtml(T.snapshotTitle) + '</h2>'
    + '<span class="ledger-hint">' + escapeHtml(T.snapshotHint) + '</span></div>';
  return '<section class="ledger-section" data-overview-snapshot>'
    + head
    + '<div class="ledger-season-cards">' + seasonCard(seasons.current) + seasonCard(seasons.off) + '</div>'
    + '<div class="ledger-state-row">' + states.map((state) => stateCard(state, Number(current.pairs || 0))).join('') + '</div>'
    + '<div class="ledger-structure">'
    + categoryBlock(currentLabel + T.categoryTitle, current.by_category, states)
    + structureBlock(currentLabel + T.classTitle, current.by_class)
    + structureBlock(currentLabel + T.supplierTitle, current.by_supplier)
    + '</div>'
    + missingNote(snapshot.missing)
    + '</section>';
};

// 2026-12-10：A 段「库存现状」搬去分析 tab 的「实时库存」卡后，
//   库存分析（改名「变动分析」）里只剩 B 段。
export const overviewHtml = (data = {}) => '<div class="ledger-overview" data-overview>'
  + changeHtml(data.change)
  + '</div>';

export { snapshotHtml };
