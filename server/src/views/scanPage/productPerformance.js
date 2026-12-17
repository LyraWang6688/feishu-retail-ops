'use strict';

/**
 * 裸扫码页「货品表现」的共享 HTML 渲染（2026-12-17）。
 * 单品 /r 和货品组 /g 共用这一份；入参只认 `{ metrics, sizeSales }`，
 * 不认 subjectType，也不写 if (group)。
 */
const { SCAN_PRODUCT_PERFORMANCE: P } = require('../../config/scanProductPerformance');
const { escapeHtml } = require('./fields');

const valueOrMissing = (value) => {
  if (value === null || value === undefined || value === '') return P.missingText;
  const n = Number(value);
  return Number.isFinite(n) ? n : P.missingText;
};

const formatMoney = (value) => {
  const n = valueOrMissing(value);
  if (n === P.missingText) return P.missingText;
  return '¥' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
};

const formatPairs = (value) => {
  const n = valueOrMissing(value);
  if (n === P.missingText) return P.missingText;
  return n.toLocaleString('en-US') + ' <small>' + escapeHtml(P.pairUnit) + '</small>';
};

const formatNumber = (value) => {
  const n = valueOrMissing(value);
  if (n === P.missingText) return P.missingText;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
};

const metricValueHtml = (spec, raw) => {
  if (spec.format === 'profit') {
    const value = String(raw ?? '').trim();
    if (!value) return '<span class="pp-value pp-value--blank">' + escapeHtml(P.missingText) + '</span>';
    const tone = value === P.profit.gain ? 'pp-value--gain' : (value === P.profit.loss ? 'pp-value--loss' : 'pp-value--even');
    return '<span class="pp-value ' + tone + '">' + escapeHtml(value) + '</span>';
  }
  if (spec.format === 'money') return '<span class="pp-value pp-value--money">' + formatMoney(raw) + '</span>';
  if (spec.format === 'pairs') return '<span class="pp-value">' + formatPairs(raw) + '</span>';
  return '<span class="pp-value">' + formatNumber(raw) + '</span>';
};

const productPerformanceHtml = (performance) => {
  if (!performance || !performance.metrics) return '';
  const metrics = performance.metrics;
  const sizeSales = Array.isArray(performance.sizeSales) ? performance.sizeSales : [];
  const total = sizeSales.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
  const metricHtml = P.metrics.map((spec) => '<div class="pp-metric" data-pp-metric="' + escapeHtml(spec.key) + '">'
    + '<span class="pp-metric-label">' + escapeHtml(spec.label) + '</span>'
    + metricValueHtml(spec, metrics[spec.key]) + '</div>').join('');
  const rows = sizeSales.length
    ? '<table class="pp-size-table" data-pp-size-sales><thead><tr><th scope="col">' + escapeHtml(P.sizeHeader.size) + '</th><th scope="col">' + escapeHtml(P.sizeHeader.quantity) + '</th></tr></thead><tbody>'
      + sizeSales.map((row) => '<tr><td><span class="pp-size">' + escapeHtml(row.size) + '</span></td><td>' + formatPairs(row.quantity) + '</td></tr>').join('')
      + '</tbody><tfoot><tr class="pp-total"><td>' + escapeHtml(P.totalLabel) + '</td><td>' + formatPairs(total) + '</td></tr></tfoot></table>'
    : '<p class="pp-empty">' + escapeHtml(P.emptySizeText) + '</p>';
  return '<section class="card pp-card" data-view="product-performance" aria-labelledby="pp-title">'
    + '<div class="pp-head"><div><h2 id="pp-title">' + escapeHtml(P.title) + '</h2><p class="pp-sub">' + escapeHtml(P.subtitle) + '</p></div>'
    + '<span class="pp-badge">' + escapeHtml(P.adminBadge) + '</span></div>'
    + '<div class="pp-metrics">' + metricHtml + '</div>'
    + '<div class="pp-sizes"><div class="pp-sizes-head"><h3>' + escapeHtml(P.sizeTitle) + '</h3><span>' + escapeHtml(P.sizeHint) + '</span></div>' + rows + '</div>'
    + '</section>';
};

const PRODUCT_PERFORMANCE_STYLE = `
.pp-card{margin:12px 0;padding:14px}
.pp-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:12px}
.pp-head h2{margin:0;font-size:18px;line-height:1.3;letter-spacing:-.01em}
.pp-sub{margin:3px 0 0;color:var(--text-muted);font-size:11px}
.pp-badge{display:inline-flex;align-items:center;margin-top:1px;padding:3px 6px;border-radius:6px;background:#eef4ff;color:#2f6fed;font-size:10px;font-weight:600;white-space:nowrap}
.pp-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid #e6e9ef;border-left:1px solid #e6e9ef;border-radius:9px;overflow:hidden}
.pp-metric{min-width:0;padding:10px 9px 9px;border-right:1px solid #e6e9ef;border-bottom:1px solid #e6e9ef;background:var(--surface-soft)}
.pp-metric-label{display:block;color:var(--text-secondary);font-size:11px;line-height:1.35}
.pp-value{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 3px;margin-top:4px;font-size:20px;line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.pp-value small{font-size:11px;font-weight:500;color:var(--text-secondary);letter-spacing:0}
.pp-value--money{font-size:18px}
.pp-value--gain{color:var(--success)}
.pp-value--loss{color:var(--danger)}
.pp-value--blank{color:var(--text-muted);font-weight:500}
.pp-sizes{margin-top:16px}
.pp-sizes-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:4px}
.pp-sizes-head h3{margin:0;font-size:14px;font-weight:600}
.pp-sizes-head span{color:var(--text-muted);font-size:10px;text-align:right}
.pp-size-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:13px}
.pp-size-table th{color:var(--text-muted);font-size:11px;font-weight:400;text-align:left;padding:5px 0;border-bottom:1px solid var(--border)}
.pp-size-table th:last-child,.pp-size-table td:last-child{text-align:right}
.pp-size-table td{padding:7px 0;border-bottom:1px solid var(--border-light);color:var(--text);font-variant-numeric:tabular-nums}
.pp-size-table td:last-child{font-weight:600}
.pp-size-table tbody tr:last-child td{border-bottom:0}
.pp-total td{font-weight:600;border-top:1px solid var(--border);background:var(--surface-soft);padding:7px 0}
.pp-size{display:inline-block;min-width:30px;color:var(--text-secondary);font-size:12px}
.pp-empty{margin:8px 0 0;color:var(--text-muted);font-size:var(--font-size-xs)}
@media (max-width:370px){.pp-card{padding:12px 10px}.pp-metric{padding:9px 7px}.pp-value{font-size:18px}.pp-value--money{font-size:16px}.pp-value--gain,.pp-value--loss{font-size:15px}.pp-sub{max-width:190px}}
`;

module.exports = { productPerformanceHtml, PRODUCT_PERFORMANCE_STYLE, formatMoney, formatPairs, formatNumber };