'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'public/workbench/features/sales-query/index.js')).href);

const summary = (overrides = {}) => ({
  revenue: 13358.7,
  net_revenue: 13030.7,
  refund_amount: 328,
  retained: { amount: 377, count: 2 },
  unpaid: { amount: 160, count: 2 },
  pending: { amount: 0, count: 0 },
  accessory_sales: { amount: 143.9 },
  payment_methods: [{ method: '微信扫码', amount: 8912.9, count: 57 }],
  delivered: { count: 75, amount: 12159 },
  undelivered: { count: 0, amount: 0 },
  by_category: [],
  by_type: [],
  ...overrides,
});

test('AC-SQ8 销售金额卡：净额主数字 + 第二行小字等式 + 配品/留存/未计入', async () => {
  const { overviewHtml } = await load();
  const html = overviewHtml({ summary: summary() });
  assert.match(html, /sq-revenue-net-value/, '净额是独立主数字');
  assert.match(html, /营业净额<\/span>\s*<b class="sq-revenue-net-value">¥13,030\.7<\/b>/, '第一层：净额');
  assert.match(html, /营业总额 ¥13,358\.7 − 退款 ¥328/, '第二层：小字等式');
  assert.match(html, /其中包括配品销售：¥143\.9/, '配品销售永远显示');
  assert.match(html, /留存款 ¥377（未退，已含在净额里）/, '留存说明');
  assert.match(html, /未计入：未收款 ¥160/, '未收款提示；待结算 0 不出现');
  assert.doesNotMatch(html, /待结算 ¥0/);
  assert.match(html, /微信扫码/, '交易方式表格仍在（毛额）');
});

test('AC-SQ9 留存/未计入为 0 时隐藏这两行，配品销售仍显示', async () => {
  const { overviewHtml } = await load();
  const html = overviewHtml({ summary: summary({ retained: { amount: 0, count: 0 }, unpaid: { amount: 0, count: 0 }, pending: { amount: 0, count: 0 }, refund_amount: 0, net_revenue: 13358.7 }) });
  assert.doesNotMatch(html, /留存款/);
  assert.doesNotMatch(html, /未计入/);
  assert.match(html, /其中包括配品销售：¥143\.9/);
  assert.match(html, /¥13,358\.7/);
});

test('AC-SQ11 销售数量：三行（已交付/未交付/退货区），同按类别字体，每类带金额', async () => {
  const { overviewHtml } = await load();
  const html = overviewHtml({ summary: summary({
    delivered: { count: 3, amount: 240, exchange_count: 1 },
    undelivered: { count: 1, amount: 60 },
    volume_breakdown: {
      delivered: { spot: { count: 2, amount: 160 }, prepaid: { count: 0, amount: 0 }, exchange: { count: 1, amount: 80 } },
      undelivered: { prepaid: { count: 1, amount: 60 }, exchange: { count: 0, amount: 0 } },
      returns: { count: 1, amount: 40 },
    },
    after_sales: {
      returns: { orders: 1, items: 1, refund_amount: 40, retained_amount: 20 },
      exchanges: { orders: 1, items: 1 },
    },
  }) });
  const volume = html.slice(html.indexOf('sq-volume-list'), html.indexOf('sq-breakdown'));
  assert.equal((volume.match(/class="sq-volume-row"/g) || []).length, 3, '三个纵向 row');
  assert.ok(html.includes('class="sq-card sq-volume-list"'), '三行使用按类别/按品类同款 sq-card');
  const iDel = volume.indexOf('data-volume-row="delivered"');
  const iUnd = volume.indexOf('data-volume-row="undelivered"');
  const iRet = volume.indexOf('data-volume-row="returns"');
  assert.ok(iDel >= 0 && iDel < iUnd && iUnd < iRet, '顺序：已交付 → 未交付 → 退货区');
  assert.match(volume, /<span class="sq-volume-name">已交付<\/span>\s*<strong class="sq-volume-count">3 双<\/strong>\s*<span class="sq-volume-amount">¥240<\/span>/);
  assert.match(volume, /<span class="sq-volume-name">未交付<\/span>\s*<strong class="sq-volume-count">1 双<\/strong>\s*<span class="sq-volume-amount">¥60<\/span>/);
  assert.match(volume, /<span class="sq-volume-name">退货区<\/span>\s*<strong class="sq-volume-count">1 双<\/strong><span class="sq-volume-amount">¥40<\/span>/);
  for (const [label, value] of [['现货', '2 双 · ¥160'], ['预定', '0 双 · ¥0'], ['换货', '1 双 · ¥80'], ['预定', '1 双 · ¥60'], ['换货', '0 双 · ¥0'], ['退货', '1 双 · ¥40']]) {
    const sub = `<div class="sq-volume-subitem"><span class="sq-volume-subname">${label}</span> <span class="sq-volume-subvalue">${value}</span></div>`;
    assert.ok(volume.includes(sub), '小类各自一行带金额: ' + label + ' ' + value);
  }
  const deliveredBlock = volume.slice(volume.indexOf('data-volume-row="delivered"'), volume.indexOf('data-volume-row="undelivered"'));
  const undeliveredBlock = volume.slice(volume.indexOf('data-volume-row="undelivered"'), volume.indexOf('data-volume-row="returns"'));
  const returnsBlock = volume.slice(volume.indexOf('data-volume-row="returns"'));
  assert.equal((deliveredBlock.match(/class="sq-volume-subitem"/g) || []).length, 3, '已交付：现货/预定/换货各一行');
  assert.equal((undeliveredBlock.match(/class="sq-volume-subitem"/g) || []).length, 2, '未交付：预定/换货各一行');
  assert.equal((returnsBlock.match(/class="sq-volume-subitem"/g) || []).length, 1, '退货区：退货一行');
  assert.doesNotMatch(volume, /sq-volume-cards/, '不再用三列小卡片');
  assert.doesNotMatch(volume, /预定未交付/, '旧「预定未交付」标题被拆掉');
  assert.doesNotMatch(volume, /退换货/, '旧退换货卡不再单独出现');
  assert.doesNotMatch(volume, /按交付日|按销售日|其中换货补发/, '数量块不带日期说明/换货补发');
  const breakdown = html.slice(html.indexOf('sq-breakdown'));
  assert.doesNotMatch(breakdown, /按交付日|按销售日/, '按类别/按品类表头也不带日期说明');
  assert.doesNotMatch(html, /售后情况/);
  assert.match(html, /预定拿走/);
});

test('AC-SQ11b 售后流水不可用：退货区显示暂时无法统计，不显示 0 双', async () => {
  const { overviewHtml } = await load();
  const html = overviewHtml({ summary: summary({
    after_sales: {
      unavailable: true,
      returns: { orders: 0, items: 0, refund_amount: 0, retained_amount: 0 },
      exchanges: { orders: 0, items: 0 },
    },
  }) });
  const volume = html.slice(html.indexOf('sq-volume-list'), html.indexOf('sq-breakdown'));
  assert.match(volume, /售后流水读取失败，暂时无法统计/);
  assert.match(volume, /退货区/);
  const returnsRow = volume.slice(volume.indexOf('data-volume-row="returns"'));
  assert.doesNotMatch(returnsRow, /sq-volume-subitem/, '售后不可用时不显示退货 0 双明细');
  assert.doesNotMatch(returnsRow, /退货 0 双/);
});

test('AC-SQ12 售后流水：逐条展示原成交、退款/留存、换货新鞋与差价', async () => {
  const { afterSalesHtml } = await load();
  const html = afterSalesHtml({ summary: summary({
    after_sales_rows: [
      {
        action: '退货',
        completed_at: Date.UTC(2026, 11, 4, 2, 0),
        original: { sold_at: Date.UTC(2026, 11, 1, 2, 0), amount: 200, item_no: '3002', color: '黑色', size: 38 },
        money: { action: '退款', amount: 200, method: '微信扫码' },
        exchange: null,
        operator: '赵瑞玲',
        remark: '',
      },
      {
        action: '换货',
        completed_at: Date.UTC(2026, 11, 4, 3, 0),
        original: { sold_at: Date.UTC(2026, 10, 27, 2, 0), amount: 79, item_no: '66015', color: '黑色', size: 38 },
        money: { action: '补差价', amount: 10, method: '现金' },
        exchange: { item_no: '86822', color: '黑色', size: 39, amount: 89, diff_amount: 10 },
        operator: '赵瑞玲',
        remark: '',
      },
    ],
  }) });
  assert.match(html, /售后 12-04/);
  assert.match(html, /原成交 12-01 · 3002 · 黑色 · 38码 · ¥200/);
  assert.match(html, /退款 · ¥200 · 微信扫码/);
  assert.match(html, /换为 86822 · 黑色 · 39码 · ¥89/);
  assert.match(html, /补差价 · ¥10 · 现金/);
  assert.match(html, /售后人 赵瑞玲/);
  assert.doesNotMatch(html, /退货 0 单 · 0 双/);
});

test('AC-SQ17 经营概览：预定拿走区保留，售后情况已搬去独立 tab', async () => {
  const { overviewHtml } = await load();
  const html = overviewHtml({
    summary: summary({
      after_sales: { returns: { orders: 0, items: 0, refund_amount: 0, retained_amount: 0 }, exchanges: { orders: 0, items: 0 }, unavailable: false },
      after_sales_rows: [],
      preorder_taken: {
        count: 2,
        amount: 567,
        rows: [
          { order_no: 'XSD-A', number: '832-607', color: '黑色', size: 38, amount: 269, sold_at: Date.parse('2026-12-04T09:56:00+08:00'), delivered_at: Date.parse('2026-12-09T22:58:00+08:00'), status: '已交付' },
          { order_no: 'XSD-B', number: '5689', color: '黑色', size: 40, amount: 298, sold_at: Date.parse('2026-11-25T15:40:00+08:00'), delivered_at: Date.parse('2026-11-28T18:10:00+08:00'), status: '已退货' },
        ],
      },
    }),
  });
  assert.match(html, /预定拿走/);
  assert.doesNotMatch(html, /售后情况/, '售后情况已搬到「售后明细」tab，经营概览里不再出现');
  assert.match(html, /共 2 双 · ¥567/);
  assert.match(html, /XSD-A/);
  assert.match(html, /预定 12-04/);
  assert.match(html, /交付 12-09/);
  assert.match(html, /已退货/);
});
test('AC-SQ18 交易方式支持横向滚动：长方式名不截断，整行在 scroll-hint 容器里', async () => {
  const { overviewHtml } = await load();
  const longName = '100元代金券部分商品适用参考吊牌价89.9';
  const html = overviewHtml({
    summary: summary({
      payment_methods: [{ method: longName, amount: 512.4, count: 6 }, { method: '微信扫码', amount: 100, count: 1 }],
      pending_methods: [{ method: '抖音团购券', amount: 50, count: 1 }],
    }),
  });
  assert.match(html, /sq-methods-table/, '交易方式改成表格');
  assert.match(html, /累计金额/);
  assert.match(html, /累计笔数/);
  assert.doesNotMatch(html, /sq-bar-row/, '条形图已移除');
  assert.match(html, new RegExp(longName), '长方式名不能被截断/省略');
  const css = fs.readFileSync(path.join(ROOT, 'public/workbench/features/sales-query/sales-query.css'), 'utf8');
  const firstCol = css.match(/\.sq-methods-table th:first-child, \.sq-methods-table td:first-child \{([^}]*)\}/);
  assert.ok(firstCol, '交易方式首列规则必须在');
  assert.match(firstCol[1], /white-space:\s*normal/, '覆盖全局 nowrap，长方式名才能换行');
  assert.match(firstCol[1], /overflow-wrap:\s*anywhere/, '长串可断行');
});

test('AC-SQ20 售后明细 tab：明细卡 / 两行汇总 / 读失败三种分支', async () => {
  const { afterSalesHtml } = await load();
  const withRows = afterSalesHtml({ summary: summary({
    after_sales: { returns: { orders: 1, items: 1, refund_amount: 0, retained_amount: 0 }, exchanges: { orders: 0, items: 0 }, unavailable: false },
    after_sales_rows: [{
      action: '退货', completed_at: Date.parse('2026-12-04T10:00:00+08:00'),
      original: { sold_at: Date.parse('2026-11-28T18:00:00+08:00'), number: '5689', color: '黑色', size: 40, amount: 298 },
      money: { action: '退款', amount: 298, method: '微信' },
    }],
  }) });
  assert.match(withRows, /售后情况/);
  assert.match(withRows, /黑色 · 40码/);
  assert.match(withRows, /退款 · ¥298 · 微信/);
  const fallback = afterSalesHtml({ summary: summary({ after_sales_rows: [] }) });
  assert.match(fallback, /sq-after-sales/);
  assert.match(fallback, /退货/);
  assert.match(fallback, /换货/);
  const unavailable = afterSalesHtml({ summary: summary({ after_sales: { unavailable: true, returns: { orders: 0, items: 0 }, exchanges: { orders: 0, items: 0 } }, after_sales_rows: [] }) });
  assert.match(unavailable, /sq-after-unavailable/);
});

test('预定拿走卡片：单号与商品信息固定两行（不随宽度随机换行）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public/workbench/features/sales-query/sales-query.css'), 'utf8');
  const rule = css.match(/\.sq-preorder-main \{([^}]*)\}/);
  assert.ok(rule, '必须有 .sq-preorder-main');
  assert.match(rule[1], /flex-direction:\s*column/, '单号第一行、商品信息第二行');
});
