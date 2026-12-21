'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');

const {
  createSalesVoucherService, buildSalesVoucherView, receivedAmountOf,
} = require('../src/services/salesVoucherService');
const { renderSalesVoucher, renderSalesVoucherPdf } = require('../src/services/salesVoucherArtifactService');
const { normalizeRequest, requestKeyOf, createLabelPrintQueueService } = require('../src/services/labelPrintQueueService');
const { LabelPrintJobStore } = require('../src/infrastructure/labelPrintJobStore');
const { LABEL_PRINT_QUEUE } = require('../src/config/labelPrintQueue');
const { SALES_VOUCHER_PRINT, SALES_VOUCHER_THEMES } = require('../src/config/salesVoucherPrint');

const t = (value) => ({ text: value, type: 'text' });
const ms = (iso) => Date.parse(iso);

function sampleRows() {
  const entry = { record_id: 'rec_entry', fields: {
    '销售单号': 'XSD-20261217-0007',
    '录单日': ms('2026-12-17T18:48:51+08:00'),
    '录单人': [{ name: '赵瑞玲' }],
    '销售明细': [{ record_ids: ['rec_d1', 'rec_d2'], type: 'text' }],
    '收款明细': [{ record_ids: ['rec_p1'], type: 'text' }],
    '赠品说明': '棉垫×1、布垫×1', '配品': '', '配品总额': '0', '总金额': 460, '待收款': 0,
  } };
  const details = [
    { record_id: 'rec_d1', fields: {
      '货号': [t('76227A')], '品类': [t('休闲棉鞋')], '颜色': [t('黑色')], '尺码': [t('42')],
      '实收金额': '211', '销售单价': [219], '交易类型': [t('现货')], '履约状态': '已交付',
      '交付日': ms('2026-12-17T18:49:10.252+08:00'),
    } },
    { record_id: 'rec_d2', fields: {
      '货号': [t('K86661')], '品类': [t('单鞋')], '颜色': [t('白蓝')], '尺码': [t('43')],
      '实收金额': '249', '销售单价': [249], '交易类型': [t('现货')], '履约状态': '已交付',
      '交付日': ms('2026-12-17T18:49:10.252+08:00'),
    } },
  ];
  const payments = [{ record_id: 'rec_p1', fields: {
    '支付方式': [{ text: '微信扫码' }], '钱款状态': '已收款', '收支方向': '收入',
    '交易金额': '460', '收付日': ms('2026-12-17T18:49:06.378+08:00'),
  } }];
  const detailsById = new Map(details.map((r) => [r.record_id, r]));
  const paymentsById = new Map(payments.map((r) => [r.record_id, r]));
  return { entry, details, payments, detailsById, paymentsById };
}

test('SV1 销售凭证视图：原样读取 0007 的明细/赠品/收款与实收', () => {
  const { entry, detailsById, paymentsById } = sampleRows();
  const v = buildSalesVoucherView(entry, detailsById, paymentsById);
  assert.equal(v.orderNo, 'XSD-20261217-0007');
  assert.equal(v.recordedAtText, '2026-12-17 18:48:51');
  assert.equal(v.deliveryText, '2026-12-17 18:49:10');
  assert.equal(v.recorder, '赵瑞玲');
  assert.equal(v.itemCount, 2);
  assert.equal(v.items[0].code, '76227A');
  assert.equal(v.items[0].detailRecordId, 'rec_d1');
  assert.equal(v.items[0].actualAmount, 211);
  assert.equal(v.items[0].listPrice, 219);
  assert.equal(v.giftText, '棉垫×1、布垫×1');
  assert.equal(v.receivedAmount, 460);
  assert.equal(v.dueAmount, 0);
  assert.equal(v.payments[0].receivedAtText, '2026-12-17 18:49:06');
});

test('SV2 售后退/换货的旧明细不进商品明细；换货新行有效；实收扣退款口径与已回填一致', () => {
  const { entry, detailsById, paymentsById } = sampleRows();
  detailsById.get('rec_d2').fields['履约状态'] = '已换货';
  detailsById.get('rec_d1').fields['履约状态'] = '已退货';
  const vAfterReturn = buildSalesVoucherView(entry, detailsById, paymentsById);
  assert.equal(vAfterReturn.itemCount, 0, '原已退货/已换货明细不计入当前商品');
  const d3 = { record_id: 'rec_d3', fields: { ...detailsById.get('rec_d2').fields, '交易类型': [t('换货')], '履约状态': '已交付' } };
  detailsById.set('rec_d3', d3);
  entry.fields['销售明细'] = [{ record_ids: ['rec_d1', 'rec_d2', 'rec_d3'], type: 'text' }];
  const v = buildSalesVoucherView(entry, detailsById, paymentsById);
  assert.equal(v.itemCount, 1, '换货新行（已交付）才是当前有效商品');
  assert.equal(v.items[0].tradeType, '换货');
  assert.equal(receivedAmountOf([
    { status: '已收款', amount: 100 }, { status: '已抵扣', amount: 50 }, { status: '已退款', amount: 30 },
  ]), 120);
});

test('SV3 80mm 渲染：单页 PDF / 宽 80mm / 高 121.5mm / 203dpi PNG / 无顶部粗横线 / 精简版', async () => {
  const { entry, detailsById, paymentsById } = sampleRows();
  const voucher = buildSalesVoucherView(entry, detailsById, paymentsById);
  const rendered = renderSalesVoucher({ voucher });
  const firstLine = rendered.svg.indexOf('<line');
  const title = rendered.svg.indexOf('>销售凭证<');
  assert.ok(title > 0 && (firstLine < 0 || title < firstLine), '第一块必须是「销售凭证」而不是顶部横线');
  assert.equal(/stroke-width="0\.7".*\/>/.test(rendered.svg), false, '不能有 0.7mm 顶部粗横线');
  for (const m of rendered.svg.matchAll(/stroke-width="([0-9.]+)"/g)) {
    assert.ok(Number(m[1]) <= 0.3, '分隔线不能再用 0.45/0.7mm 粗线');
  }
  assert.match(rendered.svg, /销售凭证/);
  assert.match(rendered.svg, /邯美皮鞋感谢您的购买/);
  assert.equal((rendered.svg.match(/邯美皮鞋/g) || []).length, 1, '页首品牌行已去，只在页脚感谢语里出现');
  assert.equal(rendered.svg.includes('单号'), false, '单号也已去掉');
  assert.match(rendered.svg, /销售时间/);
  assert.match(rendered.svg, /76227A/);
  assert.equal(rendered.svg.includes('付款方式'), false, '付款方式按用户最新要求不写');
  assert.equal(rendered.svg.includes('微信扫码'), false, '商品行不再显示收款方式');
  assert.equal(rendered.svg.includes('销售单价'), false, '销售单价已被付款方式替换');
  assert.equal(rendered.svg.includes('交付时间'), false, '交付时间行已删');
  assert.equal(rendered.svg.includes('录单人'), false, '录单人行已删');
  assert.equal(rendered.svg.includes('收款明细'), false, '收款明细整块已删');
  assert.equal(rendered.svg.includes('已收 ¥'), false, '收款明细框内的已收不再出现');
  assert.equal(rendered.svg.includes('待收 ¥'), false, '无欠款时凭证不出现待收金额');
  assert.equal(SALES_VOUCHER_PRINT.paddingTopMm, 0.2, '顶部 padding 收到 0.2mm（首行墨迹约0.35mm）');
  assert.equal(rendered.pageInfo.widthMm, 80);
  assert.equal(rendered.pageInfo.heightMm, 121.5);

  const out = await renderSalesVoucherPdf({ voucher });
  assert.equal(out.meta.page_count, 1);
  assert.equal(out.meta.width_mm, 80);
  assert.equal(out.meta.height_mm, 121.5);
  assert.match(out.pdf.toString('latin1'), /\/MediaBox \[0 0 226\.7717 344\.4094\]/);
  assert.equal((out.pdf.toString('latin1').match(/\/Type \/Page[^s]/g) || []).length, 1);
  const png = await sharp(out.pngFirst).metadata();
  assert.equal(png.width, 639);
  assert.equal(png.height, 971);
});

test('SV3a 有欠款时印「待收 ¥xx.xx」；待收为 0 不印', () => {
  const { entry, detailsById, paymentsById } = sampleRows();
  const paid = buildSalesVoucherView(entry, detailsById, paymentsById);
  const paidRendered = renderSalesVoucher({ voucher: paid });
  const paidSvg = paidRendered.svg;
  assert.equal(paidSvg.includes('待收 ¥'), false, '待收=0 不显示');
  const dueEntry = { ...entry, fields: { ...entry.fields, 待收款: 268 } };
  const due = buildSalesVoucherView(dueEntry, detailsById, paymentsById);
  assert.equal(due.dueAmount, 268);
  const dueRendered = renderSalesVoucher({ voucher: due });
  const dueDigital = renderSalesVoucher({ voucher: due, theme: 'digital' });
  const textsOf = (svg) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
  const dueTexts = textsOf(dueRendered.svg);
  const dueIdx = dueTexts.indexOf('待收 ¥268.00');
  assert.ok(dueIdx > 0, '有待收 268 时印出来');
  assert.equal(dueTexts[dueIdx - 1], '2026-12-17 18:48:51', '待收紧跟在销售时间值下面');
  assert.equal(dueTexts[dueIdx + 1], '商品明细', '待收在商品明细之前');
  assert.match(dueDigital.svg, />待收 ¥268\.00</, '电子凭证同样印');
  assert.ok(dueRendered.pageInfo.heightMm > paidRendered.pageInfo.heightMm, '多一行销售时间下的待收，页高增加');
  assert.equal((dueRendered.svg.match(/待收 ¥/g) || []).length, 1, '只出现一次');
  assert.equal(/<text[^>]*text-anchor="end"[^>]*>待收/.test(dueRendered.svg), false, '不再放在右侧金额列');
});

test('SV3b 同一模板两种主题：print 黑白；digital 彩色 + 自己更紧的上下留白', () => {
  const { entry, detailsById, paymentsById } = sampleRows();
  const voucher = buildSalesVoucherView(entry, detailsById, paymentsById);
  const printSvg = renderSalesVoucher({ voucher });
  const digitalSvg = renderSalesVoucher({ voucher, theme: 'digital' });
  assert.equal(SALES_VOUCHER_THEMES.print.layout.paddingTopMm, 0.2, 'print 顶部保持原值');
  assert.equal(SALES_VOUCHER_THEMES.print.layout.bottomSafetyMm, 24.2, 'print 纸尾安全区保持原值');
  assert.equal(SALES_VOUCHER_THEMES.digital.layout.paddingTopMm, 3, 'digital 顶部 3mm，不再贴顶');
  assert.equal(SALES_VOUCHER_THEMES.digital.layout.bottomSafetyMm, 3, 'digital 不再留 24.2mm 切纸空白');
  assert.equal(printSvg.pageInfo.heightMm, 121.5, 'print 高度不变');
  assert.equal(digitalSvg.pageInfo.heightMm, 102.8, 'digital 新高度：3mm 顶距 + 3mm 底安全区');
  assert.equal(printSvg.pageInfo.widthPx, digitalSvg.pageInfo.widthPx, '两种主题宽度一致');
  assert.ok(digitalSvg.pageInfo.heightPx < printSvg.pageInfo.heightPx, 'digital 比 print 短');
  const texts = (svg) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join('|');
  assert.equal(texts(printSvg.svg), texts(digitalSvg.svg), '两种主题文案和顺序一致');
  assert.notEqual(printSvg.svg, digitalSvg.svg, 'digital 确实换了颜色');
  assert.ok(printSvg.svg.includes(SALES_VOUCHER_THEMES.print.amount));
  assert.ok(digitalSvg.svg.includes(SALES_VOUCHER_THEMES.digital.amount));
  assert.ok(digitalSvg.svg.includes(SALES_VOUCHER_THEMES.digital.chipBg), 'digital 是彩色主题');
  assert.equal(SALES_VOUCHER_THEMES.digital.giftBg, '#f4f7fb', '赠品背景改浅灰蓝');
  assert.equal(SALES_VOUCHER_THEMES.digital.giftBorder, '#cfdbea');
  assert.equal(SALES_VOUCHER_THEMES.digital.giftLabelBg, '#e6eefb', '赠品标签不再亮黄');
  assert.equal(SALES_VOUCHER_THEMES.digital.giftLabelInk, '#36577f');
  assert.equal(digitalSvg.svg.includes('#fff8e8'), false, '旧的亮黄赠品背景不能回来');
  assert.throws(() => renderSalesVoucher({ voucher, theme: 'nope' }), /未知销售凭证主题/);
});
test('SV4 4 双商品 + 配品/退款的长单：页面高度随内容增加且不超过 300mm', () => {
  const { entry, detailsById, paymentsById } = sampleRows();
  const voucher = buildSalesVoucherView(entry, detailsById, paymentsById);
  const four = { ...voucher, itemCount: 4, items: [...voucher.items, ...voucher.items] };
  const r = renderSalesVoucher({ voucher: four });
  const small = renderSalesVoucher({ voucher });
  assert.equal(small.pageInfo.heightMm, 121.5);
  assert.equal(r.pageInfo.heightMm, 149.3);
  assert.ok(r.pageInfo.heightMm > small.pageInfo.heightMm && r.pageInfo.heightMm <= 300);
});

test('SV5 voucher 请求/指纹：不污染 single/group；同一单去重、again 强制新任务、不写标签请求表', async () => {
  const { entry, detailsById, paymentsById } = sampleRows();
  const voucher = buildSalesVoucherView(entry, detailsById, paymentsById);
  assert.deepEqual(normalizeRequest({ mode: 'voucher', recordId: 'rec_entry' }), { mode: 'voucher', recordId: 'rec_entry' });
  assert.equal(requestKeyOf({ mode: 'voucher', recordId: 'rec_entry' }), 'voucher|rec_entry');
  assert.equal(requestKeyOf({ mode: 'single', recordId: 'rec_entry' }), 'single|record:rec_entry');
  assert.throws(() => normalizeRequest({ mode: 'voucher' }), /缺少销售单号/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-voucher-queue-test-'));
  try {
    const store = new LabelPrintJobStore({ dir, artifactsDir: path.join(dir, 'artifacts') });
    let logged = 0;
    const voucherLogs = [];
    const queue = createLabelPrintQueueService({
      store,
      labelPrint: {},
      config: { ...LABEL_PRINT_QUEUE, storeDir: dir },
      salesVoucher: { loadVoucher: async () => voucher, renderVoucher: renderSalesVoucherPdf },
      requestLog: { record: async () => { logged += 1; } },
      voucherRequestLog: { record: async (job) => { voucherLogs.push(job); } },
    });
    const r1 = await queue.enqueueVoucher({ orderNo: voucher.orderNo, actor: 'ou_test' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(r1.reused, undefined);
    assert.equal(voucherLogs.length, 1, '新 voucher 任务 ⇒ 写一行凭证打印记录');
    assert.equal(voucherLogs[0].job_id, r1.job_id);
    const job = await queue.getJob(r1.job_id);
    assert.equal(job.source, 'voucher');
    assert.equal(job.request.mode, 'voucher');
    assert.equal(job.total_labels, 1);
    assert.deepEqual(job.numbers, [voucher.orderNo]);
    assert.equal(job.artifact.width_mm, 80);
    assert.equal(job.artifact.page_count, 1);
    assert.equal(fs.existsSync(queue.artifactPath(job.artifact.pdf)), true);
    assert.equal(logged, 0, '销售凭证不写「标签打印」请求表');
    const reused = await queue.enqueueVoucher({ orderNo: voucher.orderNo, actor: 'ou_test' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reused.reused, true);
    assert.equal(voucherLogs.length, 1, '复用任务不重复写凭证打印记录');
    const again = await queue.enqueueVoucher({ orderNo: voucher.orderNo, actor: 'ou_test', again: true });
    await new Promise((resolve) => setImmediate(resolve));
    assert.notEqual(again.job_id, r1.job_id);
    assert.equal(voucherLogs.length, 2, 'again=1 新任务 ⇒ 再写一行');
    assert.equal(voucherLogs[1].job_id, again.job_id);
    const claimed = await queue.claimNext({ deviceId: 'store-pc' });
    assert.equal(claimed.request.mode, 'voucher');
    const ack = await queue.ack({ jobId: r1.job_id, status: 'done', deviceId: 'store-pc' });
    assert.equal(ack.job.status, 'done');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SV6 列表：按日期筛 + 按单号搜索；不重写 sales query', async () => {
  const { entry, detailsById, paymentsById } = sampleRows();
  const fakeGateway = { listAll: async (key) => key === 'salesEntry' ? [entry] : key === 'salesDetail' ? [...detailsById.values()] : [...paymentsById.values()] };
  const svc = createSalesVoucherService({ gateway: fakeGateway, now: () => ms('2026-12-18T09:00:00+08:00') });
  const day = await svc.listOrders({ date: '2026-12-17' });
  assert.equal(day.total, 1);
  assert.equal(day.orders[0].orderNo, 'XSD-20261217-0007');
  const query = await svc.listOrders({ q: '0007' });
  assert.equal(query.total, 1);
  const none = await svc.listOrders({ date: '2026-12-16' });
  assert.equal(none.total, 0);
});

test('SV7 入口：销售凭证卡从占位变成真实链接，二维码标签三入口仍在', () => {
  const domains = fs.readFileSync(path.join(__dirname, '../public/workbench/config/domains.js'), 'utf8');
  const block = domains.slice(domains.indexOf("id: 'product-labels'"), domains.indexOf("id: 'product-personnel'"));
  assert.match(block, /title: '标签二维码'/);
  assert.match(block, /actions: \[/);
  assert.match(block, /title: '扫码打印'/);
  assert.match(block, /href: '\/workbench\/label-print\.html\?scan=1'/);
  assert.match(block, /title: '批量打印'/);
  assert.match(block, /title: '货品组打印'/);
  assert.match(block, /title: '纸质单据'/);
  assert.match(block, /href: '\/workbench\/sales-voucher\.html\?mode=paper'/);
  assert.match(block, /title: '电子单据'/);
  assert.match(block, /href: '\/workbench\/sales-voucher\.html\?mode=electronic'/);
  assert.equal(/sales-voucher[^\n]*placeholder: true/.test(block), false);
  assert.match(fs.readFileSync(path.join(__dirname, '../public/workbench/standalone.js'), 'utf8'), /'sales-voucher-print': \(\) => createSalesVoucherModule\(\)/);
});

test('SV8 接口：带工作台身份 /electronic 返回可解码 PNG+PDF，/jobs 仍走 voucher 打印队列', async () => {
  process.env.LARK_WEB_AUTH_ENABLED = 'true';
  process.env.LARK_WEB_SESSION_SECRET = 'sales_voucher_route_test_secret';
  process.env.LARK_AGENT_APP_ID = process.env.LARK_AGENT_APP_ID || 'cli_test_app';
  process.env.LARK_AGENT_APP_SECRET = process.env.LARK_AGENT_APP_SECRET || 'test_secret';
  delete process.env.WORKBENCH_ALLOWED_OPEN_IDS;
  const express = require('express');
  const crypto = require('node:crypto');
  const { createSalesVoucherPrintRouter } = require('../src/routes/salesVoucherPrint');
  const { entry, detailsById, paymentsById } = sampleRows();
  const voucher = buildSalesVoucherView(entry, detailsById, paymentsById);
  let sent = null;
  const queue = {
    enqueueVoucher: async (input) => { sent = input; return { job_id: 'job-voucher', numbers: [input.orderNo], total_labels: 1 }; },
    status: async () => ({ online: true, last_seen_at: '', seconds_since_seen: 0, counts: {} }),
  };
  const reader = { listOrders: async () => ({ date: '', q: '', total: 0, orders: [] }), loadVoucher: async () => voucher };
  const electronicLogs = [];
  const voucherPrintLog = { recordElectronic: async (input) => { electronicLogs.push(input); return { ok: true, action: 'created', record_id: 'rec_voucher_log_1' }; } };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.requestId = req.requestId || 'sv-route-req'; next(); });
  app.use('/api/workbench/sales-voucher', createSalesVoucherPrintRouter({ salesVoucher: reader, queue, voucherPrintLog }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  server.keepAliveTimeout = 1;
  const base = 'http://127.0.0.1:' + server.address().port;
  const payload = Buffer.from(JSON.stringify({ open_id: 'ou_test_user', name: '测试用户', exp: Date.now() + 3600 * 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', process.env.LARK_WEB_SESSION_SECRET).update(payload).digest('base64url');
  const cookie = 'workbench_session=' + payload + '.' + sig;
  try {
    const er = await fetch(base + '/api/workbench/sales-voucher/electronic', {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ orderNo: voucher.orderNo }),
    });
    const eb = await er.json();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(er.status, 200);
    assert.equal(electronicLogs.length, 1, '电子单据生成成功 ⇒ 写一行凭证打印记录（媒介=电子）');
    assert.equal(electronicLogs[0].salesEntryRecordId, 'rec_entry');
    assert.equal(electronicLogs[0].operatorOpenId, 'ou_test_user');
    assert.ok(electronicLogs[0].requestId, '带请求编号做 job_id');
    assert.equal(eb.success, true);
    assert.equal(eb.order_no, voucher.orderNo);
    assert.equal(eb.filename, '销售凭证_' + voucher.orderNo + '.png');
    const png = Buffer.from(eb.png_base64, 'base64');
    const pdf = Buffer.from(eb.pdf_base64, 'base64');
    const digitalPng = (await renderSalesVoucherPdf({ voucher, theme: 'digital' })).pngFirst;
    const printPng = (await renderSalesVoucherPdf({ voucher })).pngFirst;
    assert.equal(png.equals(digitalPng), true, '电子接口走 digital 彩色主题');
    assert.equal(png.equals(printPng), false, '电子接口不再和纸质一样是黑白');
    assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
    assert.equal(pdf.subarray(0, 4).toString('ascii'), '%PDF');
    assert.ok(png.length > 10000 && pdf.length > 10000);
    assert.equal(eb.width_mm, 80);
    const jr = await fetch(base + '/api/workbench/sales-voucher/jobs', {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ recordId: 'rec_entry', orderNo: voucher.orderNo, submit_key: 'sv-routes-1', again: true }),
    });
    const jb = await jr.json();
    assert.equal(jr.status, 200);
    assert.equal(jb.success, true);
    assert.equal(jb.job_id, 'job-voucher');
    assert.equal(sent.orderNo, voucher.orderNo);
    assert.equal(sent.again, true);
    assert.equal(sent.actor, 'ou_test_user');
    assert.equal(jb.status.online, true);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('SV9 电子单据分享文案：转发客户；微信 / 企业微信都可选，不再写死企业微信', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/workbench/features/sales-voucher/index.js'), 'utf8');
  assert.match(src, /sendCustomer: '转发客户'/);
  assert.match(src, /电子单据已生成。点「转发客户」会打开系统分享，请选择微信 \/ 企业微信和要发送的顾客。/);
  assert.match(src, /已打开分享菜单，请选择微信 \/ 企业微信并发送给顾客。/);
  assert.match(src, /生成电子销售凭证，转发给顾客/);
  assert.equal(src.includes('通过企业微信发送'), false, '按钮不再写死企业微信');
  assert.equal(src.includes('请选择企业微信并发送给顾客'), false);
  assert.match(src, /shareImageToWeChat\(e\.previewUrl\)/, '转发客户复用飞书 H5 JSAPI 图片分享');
  assert.equal(/\bnavigator\.share\s*\(/.test(src), false, '不再使用只带文字/不可靠的 Web Share 文件分享');
});
