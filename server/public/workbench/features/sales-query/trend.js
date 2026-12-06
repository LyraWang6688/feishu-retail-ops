const number = (value) => Number(value) || 0;
const total = (points, key) => points.reduce((sum, point) => sum + number(point?.[key]), 0);
const shortDate = (date) => String(date || "").slice(5).replace("-", "/");
const barHeight = (value, max) => {
  if (!(number(value) > 0) || !(max > 0)) return "0%";
  return Math.max(2, Math.round((number(value) / max) * 100)) + "%";
};
const kpi = (escapeHtml, label, value, unit = "") => `<div class="sq-trend-kpi"><small>${escapeHtml(label)}</small><b>${escapeHtml(value)}</b>${unit ? `<em>${escapeHtml(unit)}</em>` : ""}</div>`;
const chart = (escapeHtml, points, series) => {
  const max = Math.max(1, ...points.flatMap((point) => series.map((item) => number(point?.[item.key]))));
  return `<div class="sq-trend-chart">${points.map((point) => `
    <div class="sq-trend-col" title="${escapeHtml(point.date || "")}">
      <div class="sq-trend-bars">${series.map((item) => `<span class="sq-trend-bar ${escapeHtml(item.className || "")}" style="height:${barHeight(point[item.key], max)}"></span>`).join("")}</div>
      <span class="sq-trend-date">${escapeHtml(shortDate(point.date))}</span>
    </div>`).join("")}</div>
    <div class="sq-trend-legend">${series.map((item) => `<span><i class="${escapeHtml(item.className || "")}"></i>${escapeHtml(item.label)}</span>`).join("")}</div>`;
};
const groups = (points, key) => {
  const map = new Map();
  for (const point of points) {
    for (const item of Array.isArray(point?.[key]) ? point[key] : []) {
      const name = String(item.name || "").trim();
      if (!name) continue;
      if (!map.has(name)) map.set(name, { name, delivered_count: 0, delivered_amount: 0, undelivered_count: 0, undelivered_amount: 0, spark: [] });
      const bucket = map.get(name);
      bucket.delivered_count += number(item.delivered_count);
      bucket.delivered_amount += number(item.delivered_amount);
      bucket.undelivered_count += number(item.undelivered_count);
      bucket.undelivered_amount += number(item.undelivered_amount);
      bucket.spark.push(number(item.delivered_amount) + number(item.undelivered_amount));
    }
  }
  return [...map.values()].sort((a, b) => b.delivered_count + b.undelivered_count - (a.delivered_count + a.undelivered_count) || a.name.localeCompare(b.name)).slice(0, 5);
};
const sparkline = (escapeHtml, values) => {
  const max = Math.max(1, ...values);
  return `<span class="sq-trend-spark">${values.map((value) => `<i style="height:${barHeight(value, max)}"></i>`).join("")}</span>`;
};
const groupTable = (escapeHtml, points, key, label, amountText) => {
  const rows = groups(points, key);
  if (!rows.length) return "";
  return `<div class="sq-card"><div class="sq-section-head"><h2>${escapeHtml(label)}</h2></div>
    <div class="sq-table-scroll"><table class="sq-table"><thead><tr><th>名称</th><th>已交付</th><th>预定未交付</th><th>每日金额</th></tr></thead><tbody>
    ${rows.map((row) => `<tr><td>${escapeHtml(row.name)}</td><td>${row.delivered_count} 双 / ${amountText(row.delivered_amount)}</td><td>${row.undelivered_count} 双 / ${amountText(row.undelivered_amount)}</td><td>${sparkline(escapeHtml, row.spark)}</td></tr>`).join("")}
    </tbody></table></div></div>`;
};
export function renderSalesTrend(data, { PAGE, amountText, escapeHtml }) {
  const points = Array.isArray(data?.trend?.points) ? data.trend.points : [];
  if (!points.length) return `<div class="sq-placeholder"><p>${escapeHtml(PAGE.texts.trendNoData || PAGE.texts.trendBuilding)}</p></div>`;
  const summary = data?.summary || {};
  const revenue = number(summary.revenue);
  const netRevenue = number(summary.net_revenue ?? revenue);
  const refund = number(summary.refund_amount);
  const retained = number(summary.retained?.amount);
  const orders = total(points, "orders");
  const delivered = summary.delivered || { count: 0 };
  const undelivered = summary.undelivered || { count: 0 };
  const returns = summary.after_sales?.returns || { items: 0 };
  const exchanges = summary.after_sales?.exchanges || { items: 0 };
  return `
    <div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.amountTitle)}</h2></div>
    <div class="sq-trend-kpis">
      ${kpi(escapeHtml, PAGE.texts.trendRevenue, amountText(revenue))}
      ${kpi(escapeHtml, PAGE.texts.trendNetRevenue, amountText(netRevenue))}
      ${kpi(escapeHtml, PAGE.texts.trendRefund, amountText(refund))}
      ${kpi(escapeHtml, PAGE.texts.trendRetained, amountText(retained))}
      ${kpi(escapeHtml, PAGE.texts.trendOrders, String(orders), PAGE.texts.ordersUnit)}
    </div>
    <div class="sq-card"><div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.trendChartRevenue)}</h2></div>
      ${chart(escapeHtml, points, [{ key: "revenue", label: PAGE.texts.trendRevenue, className: "revenue" }, { key: "net_revenue", label: PAGE.texts.trendNetRevenue, className: "net" }])}
    </div>
    <div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.volumeTitle)}</h2></div>
    <div class="sq-trend-kpis">
      ${kpi(escapeHtml, PAGE.texts.trendDelivered, String(delivered.count || 0), PAGE.texts.itemsUnit)}
      ${kpi(escapeHtml, PAGE.texts.trendUndelivered, String(undelivered.count || 0), PAGE.texts.itemsUnit)}
      ${kpi(escapeHtml, PAGE.texts.trendReturns, String(returns.items || 0), PAGE.texts.itemsUnit)}
      ${kpi(escapeHtml, PAGE.texts.trendExchanges, String(exchanges.items || 0), PAGE.texts.itemsUnit)}
    </div>
    <div class="sq-card"><div class="sq-section-head"><h2>${escapeHtml(PAGE.texts.trendChartQuantity)}</h2></div>
      ${chart(escapeHtml, points, [{ key: "delivered_count", label: PAGE.texts.trendDelivered, className: "delivered" }, { key: "undelivered_count", label: PAGE.texts.trendUndelivered, className: "undelivered" }])}
    </div>
    <div class="sq-breakdown">
      ${groupTable(escapeHtml, points, "by_category", PAGE.texts.trendByCategory, amountText)}
      ${groupTable(escapeHtml, points, "by_type", PAGE.texts.trendByType, amountText)}
    </div>`;
}