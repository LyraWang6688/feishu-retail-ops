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
  const maxQty = Math.max(1, ...sizeSales.map((row) => Math.max(0, Number(row.quantity) || 0)));
  const ariaLabel = P.chartAriaLabelPrefix + sizeSales.map((row) => String(row.size) + '：' + (Number(row.quantity) || 0) + ' ' + P.pairUnit).join('，');
  const chartHtml = sizeSales.length
    ? '<div class="pp-chart" data-pp-size-sales role="img" aria-label="' + escapeHtml(ariaLabel) + '">'
      + sizeSales.map((row) => {
        const quantity = Number(row.quantity) || 0;
        const height = quantity > 0 ? Math.round((quantity / maxQty) * 86) : 0;
        const bar = height > 0
          ? '<span class="pp-chart-bar" style="height:' + height + 'px"></span>'
          : '<span class="pp-chart-bar pp-chart-bar--empty"></span>';
        return '<div class="pp-chart-col" data-pp-size="' + escapeHtml(row.size) + '" data-pp-quantity="' + quantity + '">'
          + '<span class="pp-chart-value">' + quantity + ' ' + escapeHtml(P.pairUnit) + '</span>' + bar
          + '<span class="pp-chart-size">' + escapeHtml(row.size) + '</span></div>';
      }).join('') + '</div>'
    : '<p class="pp-empty">' + escapeHtml(P.emptySizeText) + '</p>';
  const totalHtml = sizeSales.length
    ? '<span class="pp-sizes-total">' + escapeHtml(P.totalLabel) + ' ' + formatPairs(total) + '</span>' : '';
  return '<section class="card pp-card" data-view="product-performance" aria-labelledby="pp-title">'
    + '<div class="pp-head"><div><h2 id="pp-title">' + escapeHtml(P.title) + '</h2><p class="pp-sub">' + escapeHtml(P.subtitle) + '</p></div>'
    + '<span class="pp-badge">' + escapeHtml(P.adminBadge) + '</span></div>'
    + '<div class="pp-metrics">' + metricHtml + '</div>'
    + '<div class="pp-sizes"><div class="pp-sizes-head"><h3>' + escapeHtml(P.sizeTitle) + '</h3>' + totalHtml + '</div>' + chartHtml + '</div>'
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
.pp-sizes-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:0}
.pp-sizes-head h3{margin:0;font-size:14px;font-weight:600}
.pp-sizes-total{color:var(--text-secondary);font-size:11px;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}
.pp-sizes-total small{font-size:10px;font-weight:500;color:var(--text-muted)}
.pp-chart{display:flex;align-items:flex-end;gap:6px;margin-top:18px;padding:0 1px;border-bottom:1px solid var(--border)}
.pp-chart-col{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center}
.pp-chart-value{display:block;margin-bottom:4px;color:var(--text);font-size:11px;line-height:1.2;font-weight:650;white-space:nowrap;font-variant-numeric:tabular-nums}
.pp-chart-bar{display:block;width:min(28px,100%);border-radius:6px 6px 2px 2px;background:linear-gradient(180deg,#5c8cf4 0%,#2f6fed 100%);box-shadow:0 1px 2px rgba(47,111,237,.18)}
.pp-chart-bar--empty{height:2px;border-radius:1px;background:var(--border);box-shadow:none}
.pp-chart-size{display:block;margin-top:6px;color:var(--text-secondary);font-size:11px;line-height:1.2;font-variant-numeric:tabular-nums}
.pp-empty{margin:8px 0 0;color:var(--text-muted);font-size:var(--font-size-xs)}
@media (max-width:370px){.pp-card{padding:12px 10px}.pp-metric{padding:9px 7px}.pp-value{font-size:18px}.pp-value--money{font-size:16px}.pp-value--gain,.pp-value--loss{font-size:15px}.pp-sub{max-width:190px}}
`;

module.exports = { productPerformanceHtml, PRODUCT_PERFORMANCE_STYLE, formatMoney, formatPairs, formatNumber };