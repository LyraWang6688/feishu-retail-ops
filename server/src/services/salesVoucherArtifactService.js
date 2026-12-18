'use strict';

/**
 * 80mm 连续卷纸 · 销售凭证印刷体（SVG → PNG/JPEG → 单页 PDF）。
 * 复用 labelPrintArtifactService 的栅格化 / JPEG / PDF 三件套，生产不依赖浏览器。
 *
 * 版式（2026-12-18 用户确认 + 去粗横线）：
 *  · 顶部没有横线，纸一出来第一行就是居中的「销售凭证」；
 *  · 分区使用很细的分隔线 + 留白，不再用 0.45/0.7mm 黑粗线；
 *  · 整体 88% 缩进 80mm 页面的安全区，页面高度随内容扩展。
 */
const { SALES_VOUCHER_PRINT } = require('../config/salesVoucherPrint');
const { escapeXml, textWidthMm, mmToPx, svgToPng, pngToJpeg } = require('./labelPrintArtifactService');
const { buildPdf } = require('./labelPrintPdf');

const FONT = 'Noto Sans CJK SC, Noto Sans SC, WenQuanYi Zen Hei, PingFang SC, sans-serif';
const round2 = (n) => Number(Number(n || 0).toFixed(2));
const money = (n) => Number(n || 0).toFixed(2);

function esc(value) { return escapeXml(String(value ?? '')); }

function renderSalesVoucher({ voucher, config = SALES_VOUCHER_PRINT } = {}) {
  if (!voucher || !voucher.orderNo) throw new Error('销售凭证缺少销售单号');
  const cfg = { ...SALES_VOUCHER_PRINT, ...config };
  const T = cfg.texts;
  const W = cfg.pageWidthMm;
  const x0 = cfg.paddingXmm;
  const x1 = W - cfg.paddingXmm;
  const cw = x1 - x0;
  const parts = [];
  let y = cfg.paddingTopMm;

  const add = (s) => { parts.push(s); };
  const text = (value, x, baseline, size, extra = '') => add('<text x="' + x + '" y="' + round2(baseline) + '" font-size="' + size + '"' + (extra ? ' ' + extra : '') + '>' + esc(value) + '</text>');
  const hline = (yLine, thickness = 0.18, color = '#000', dash = '') => {
    const d = dash ? ' stroke-dasharray="' + dash + '"' : '';
    add('<line x1="' + x0 + '" x2="' + x1 + '" y1="' + round2(yLine) + '" y2="' + round2(yLine) + '" stroke="' + color + '" stroke-width="' + thickness + '"' + d + ' />');
  };
  const fw = (size, value) => textWidthMm(String(value ?? ''), size);
  const rightText = (value, baseline, size, extra = '') => text(value, x1, baseline, size, 'text-anchor="end"' + (extra ? ' ' + extra : ''));

  // ── 标题（无顶部粗横线，直接就是「销售凭证」）──────────────────────────────
  add('<text x="' + round2(W / 2 + 0.35) + '" y="' + round2(y + 6.35) + '" text-anchor="middle" font-size="7.6" font-weight="700" letter-spacing="0.65">' + esc(T.title) + '</text>');
  y += 7.6 * 1.15;
  y += 1.2;
  add('<text x="' + round2(W / 2 + 0.15) + '" y="' + round2(y + 1.85) + '" text-anchor="middle" font-size="2.25" font-weight="600" letter-spacing="0.55" fill="#333">' + esc(T.caption) + '</text>');
  y += 2.25 * 1.2;
  y += 3.7;
  hline(y, 0.18, '#000');
  y += 0.18 + 2.2;

  // ── 品牌 / 单号（同行同基线）─────────────────────────────────────────────
  const heroBase = y + 3.85;
  text(T.brand, x0, heroBase, 4.2, 'font-weight="700" letter-spacing="0.15"');
  rightText(T.orderLabel + ' ' + voucher.orderNo, heroBase, 3.05, 'font-weight="650"');
  y += 4.2 * 1.2;

  // ── 销售时间 / 交付时间 / 录单人：纵向三行 ────────────────────────────────
  y += 2.8;
  hline(y, 0.18, '#000');
  y += 0.18 + 2.3;
  const meta = [T.salesTime, T.deliveryTime, T.recorder];
  const metaVals = [voucher.recordedAtText || '—', voucher.deliveryText || '—', voucher.recorder || '—'];
  const metaRowH = 3.05 * 1.5 + 0.9;
  for (let i = 0; i < 3; i += 1) {
    const base = y + 0.45 + (3.05 * 1.5 - 3.05) / 2 + 3.05 * 0.82;
    text(meta[i], x0, base, 3.05, 'fill="#333"');
    text(metaVals[i], 26.2, base, 3.05, 'font-weight="600" font-variant-numeric="tabular-nums"');
    y += metaRowH;
  }
  y += 2.0;
  hline(y, 0.18, '#000');
  y += 0.18;

  // ── 商品明细 ────────────────────────────────────────────────────────────
  y += 3.5;
  let sectionTop = y;
  const sectionBase = sectionTop + (4.3 * 1.2 - 4.3) / 2 + 4.3 * 0.82;
  text(T.itemHeading, x0, sectionBase, 4.3, 'font-weight="700" letter-spacing="0.2"');
  rightText(T.itemCountPrefix + voucher.itemCount + T.itemCountSuffix, sectionBase - 0.35, 2.9, 'fill="#333"');
  y += 4.3 * 1.2 + 1.1;
  hline(y, 0.25, '#000');
  y += 0.25;

  function addItem(it, isAccessory = false) {
    const top = y;
    const topBase = top + 2.5 + 3.65;
    const code = isAccessory ? T.accessory : it.code;
    text(code, x0, topBase, 4.5, 'font-weight="700"');
    let after = x0 + fw(4.5, code);
    if (!isAccessory) {
      if (it.category) {
        const catX = after + 1.5;
        const catW = fw(2.55, it.category) + 2.4;
        add('<rect x="' + round2(catX) + '" y="' + round2(top + 2.5 + 0.75) + '" width="' + round2(catW) + '" height="3.5" rx="1" fill="#fff" stroke="#000" stroke-width="0.18" />');
        text(it.category, catX + 1.2, topBase - 0.25, 2.55, 'font-weight="600"');
        after = catX + catW;
      }
      if (it.tradeType && it.tradeType !== T.spotTradeType) {
        after += 1.4;
        text(it.tradeType, after, topBase - 0.25, 2.55, 'font-weight="600"');
        after += fw(2.55, it.tradeType);
      }
      if (it.fulfillmentStatus === T.undelivered) {
        after += 1.4;
        text(T.undelivered, after, topBase - 0.25, 2.55, 'font-weight="600" fill="#555"');
      }
    }
    rightText('¥' + money(isAccessory ? voucher.accessoryAmount : it.actualAmount), topBase - 0.3, 4.1, 'font-weight="700"');
    const attrs = isAccessory
      ? (voucher.accessoryText || '')
      : [it.color, it.size ? it.size + T.sizeSuffix : '', T.quantityOne].filter(Boolean).join(' · ');
    const lowBase = top + 2.5 + 4.5 * 1.25 + 0.9 + 0.8 + 3.1 * 0.82;
    text(attrs, x0, lowBase, 3.1, 'fill="#333"');
    if (!isAccessory) rightText(T.listPricePrefix + money(it.listPrice), lowBase, 2.7, 'fill="#333"');
    y += 2.5 + 4.5 * 1.25 + 0.9 + 3.1 * 1.45 + 2.1;
    hline(y, 0.15, '#777');
    y += 0.18;
  }

  if (!voucher.items.length) {
    y += 2.2;
    text(voucher.allDetailsCount > 0 ? T.allReturned : T.noItems, x0, y + 2.6, 3.0, 'fill="#333"');
    y += 4.35 + 2.2;
  } else {
    for (const item of voucher.items) addItem(item);
  }
  if (voucher.accessoryAmount > 0 || voucher.accessoryText) addItem({ code: T.accessory }, true);

  if (voucher.giftText) {
    y += 2.3;
    add('<rect x="' + x0 + '" y="' + round2(y) + '" width="' + cw + '" height="8.48" rx="1.2" fill="#fff" stroke="#000" stroke-width="0.22" />');
    const labelW = fw(2.6, T.giftLabel) + 2.2;
    add('<rect x="' + (x0 + 2) + '" y="' + round2(y + 1.85) + '" width="' + round2(labelW) + '" height="3.5" rx="0.8" fill="#000" />');
    text(T.giftLabel, x0 + 2 + round2(labelW / 2), y + 4.25, 2.6, 'text-anchor="middle" font-weight="650" fill="#fff"');
    text(voucher.giftText, x0 + 2 + labelW + 1.5, y + 4.7, 3.2, 'font-weight="600"');
    y += 8.48;
  }

  // ── 收款明细 ────────────────────────────────────────────────────────────
  y += 3.4;
  const boxTop = y;
  const payLeft = x0 + 2.8;
  const payRight = x1 - 2.8;
  const visiblePayments = (voucher.payments || []).filter((p) => Math.abs(Number(p.amount || 0)) > 0.0001);
  const timeVals = [...new Set((voucher.payments || []).map((p) => Number(p.receivedAt || 0)).filter((n) => n > 0))].sort((a, b) => a - b);
  const timeValsText = timeVals.map((t) => new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' '));
  let timeLine = T.receiptTimePrefix + (timeValsText.length ? timeValsText.join('、') : '—');
  const dueText = T.duePrefix + money(voucher.dueAmount);
  const timeSize = timeValsText.length > 1 ? 2.5 : 2.65;
  let timeLines = [timeLine];
  if (fw(timeSize, timeLine) + fw(timeSize, dueText) + 2.2 > cw - 5.6) {
    // 多条时间过长：先列「收款时间」，再逐条时间；待收另起一行靠右
    timeLines = [T.receiptTimePrefix.replace(/\s+$/, '')].concat(timeValsText.length ? timeValsText : ['—']);
    timeLines.push(dueText);
  } else {
    timeLines[0] = timeLine;
  }
  const payRowBlock = visiblePayments.length * (2.1 + 5.05);
  const timeLineH = timeSize * 1.5;
  const payBoxH = 2.6 + 4.3 * 1.2 + payRowBlock + 2.2 + 0.18 + 1.5 + timeLines.length * timeLineH + 2.4;
  add('<rect x="' + x0 + '" y="' + round2(boxTop) + '" width="' + cw + '" height="' + round2(payBoxH) + '" rx="1.5" fill="#fff" stroke="#000" stroke-width="0.3" />');

  let py = boxTop + 2.6;
  text(T.paymentHeading, payLeft, py + 4.1, 4.3, 'font-weight="700" letter-spacing="0.2"');
  rightText(T.receivedPrefix + money(voucher.receivedAmount), py + 4.25, 4.4, 'font-weight="700"');
  py += 4.3 * 1.2;
  for (const p of visiblePayments) {
    py += 2.1;
    const base = py + 3.45;
    const isRefund = p.status === T.paymentStatuses.refunded || p.direction === T.paymentStatuses.directionRefund;
    const main = p.method || (p.status === T.paymentStatuses.deducted ? T.paymentStatuses.deducted : p.status === T.paymentStatuses.unpaid ? T.paymentStatuses.unpaid : p.status === T.paymentStatuses.pending ? T.paymentStatuses.pending : (p.status || T.paymentStatuses.unknownMethod));
    add('<circle cx="' + round2(payLeft + 0.58) + '" cy="' + round2(base - 1.0) + '" r="0.55" fill="#000" />');
    let label = main;
    if (isRefund) label += T.refundTag;
    else if (p.status === T.paymentStatuses.pending) label += T.pendingTag;
    text(label, payLeft + 2.1, base, 3.25, 'font-weight="600"');
    rightText((isRefund ? '−¥' : '¥') + money(p.amount), base, 3.55, 'font-weight="700"' + (isRefund ? ' fill="#555"' : ''));
    py += 5.05;
  }
  if (!visiblePayments.length) {
    // keep the same breathing room as one muted line in HTML
    py += 0;
  }
  py += 2.2;
  hline(py, 0.18, '#555', '0.8 0.65');
  py += 0.18 + 1.5;
  const dueRight = timeLines[timeLines.length - 1] === dueText && timeLines.length > 1;
  for (let i = 0; i < timeLines.length; i += 1) {
    const b = py + (timeSize * 1.5 - timeSize) / 2 + timeSize * 0.82;
    if (dueRight && i === timeLines.length - 1) {
      rightText(dueText, b, timeSize, 'fill="#333"');
    } else {
      text(timeLines[i], payLeft, b, timeSize, 'fill="#333"');
    }
    if (i === 0 && !dueRight) {
      // same flex line as the first time line (common single-payment case)
      rightText(dueText, b, timeSize, 'fill="#333"');
    }
    py += timeLineH;
  }
  py += 2.4;
  y = boxTop + payBoxH;

  // ── 页尾 ────────────────────────────────────────────────────────────────
  y += 4.2;
  hline(y, 0.25, '#000');
  y += 0.25 + 2.5;
  add('<text x="' + round2(W / 2) + '" y="' + round2(y + 4.0) + '" text-anchor="middle" font-size="4.15" font-weight="700" letter-spacing="0.55">' + esc(T.thanks) + '</text>');
  y += 4.15 * 1.3;
  y += 1.8;
  const fineSize = 2.45;
  text(T.fine1, x0 + cw / 2, y + 1.95, fineSize, 'text-anchor="middle" fill="#333"');
  y += fineSize * 1.65;
  text(T.fine2, x0 + cw / 2, y + 1.95, fineSize, 'text-anchor="middle" fill="#333"');
  y += fineSize * 1.65;
  y += cfg.paddingBottomMm;

  const designH = Math.ceil(y * 10) / 10;
  const pageHeightMm = Math.max(cfg.minPageHeightMm, Math.ceil((designH * cfg.designScale + cfg.bottomSafetyMm) * 10) / 10);
  const wpx = mmToPx(W, cfg.dpi);
  const hpx = mmToPx(pageHeightMm, cfg.dpi);
  const offsetX = (W - W * cfg.designScale) / 2;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + wpx + '" height="' + hpx + '" viewBox="0 0 ' + W + ' ' + pageHeightMm + '">'
    + '<rect width="' + W + '" height="' + pageHeightMm + '" fill="#fff" />'
    + '<g transform="translate(' + round2(offsetX) + ' 0) scale(' + cfg.designScale + ')" font-family="' + FONT + '" fill="#000">'
    + parts.join('')
    + '</g></svg>';
  const pageInfo = { widthMm: W, heightMm: pageHeightMm, widthPx: wpx, heightPx: hpx };
  return { svg, pageInfo, designHeightMm: designH, buildPdfInput: pageInfo };
}

async function renderSalesVoucherPdf({ voucher, config = SALES_VOUCHER_PRINT } = {}) {
  const result = renderSalesVoucher({ voucher, config });
  const png = await svgToPng(result.svg);
  const jpeg = await pngToJpeg(png, { quality: config.jpegQuality });
  const p = result.pageInfo;
  const pdf = buildPdf([{ jpeg, widthPx: p.widthPx, heightPx: p.heightPx, widthMm: p.widthMm, heightMm: p.heightMm }], { title: SALES_VOUCHER_PRINT.texts.title + ' ' + voucher.orderNo });
  return {
    pdf, pngFirst: png,
    pages: [{ number: voucher.orderNo, widthPx: p.widthPx, heightPx: p.heightPx, widthMm: p.widthMm, heightMm: p.heightMm, item_no: voucher.orderNo }],
    meta: {
      dpi: config.dpi, canvas: 'voucher-80mm', rotate: 0, scale: config.designScale,
      width_mm: p.widthMm, height_mm: p.heightMm,
      width_pt: Number((p.widthMm * 72 / 25.4).toFixed(4)),
      height_pt: Number((p.heightMm * 72 / 25.4).toFixed(4)),
      label_width_mm: p.widthMm, label_height_mm: p.heightMm,
      page_count: 1, pdf_bytes: pdf.length,
      design_width_mm: 80, design_scale: config.designScale,
    },
  };
}

module.exports = { renderSalesVoucher, renderSalesVoucherPdf };
