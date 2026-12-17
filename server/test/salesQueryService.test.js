'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSalesQueryService } = require('../src/services/salesQueryService');

const TODAY = Date.parse('2026-11-18T12:00:00+08:00');
const at = (day, hour = 10) => new Date(`2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00+08:00`).getTime();
const fixture = () => ({
  all_payments: [
    { record_id: 'p_paid', status: '已收款', amount: 100, method: '微信扫码', received_at: at(18, 10), sales_entry_record_id: 'e1' },
    { record_id: 'p_pending', status: '待平台结算', amount: 50, method: '抖音团购券', received_at: at(18, 11), sales_entry_record_id: 'e1' },
    { record_id: 'p_pending_wait', status: '待平台结算', amount: 30, method: '抖音团购券', received_at: null, created_at: at(18, 14), sales_entry_record_id: 'e1' },
    { record_id: 'p_noshoe', status: '已收款', amount: 19, method: '微信扫码', received_at: at(18, 12), receipt_id: 'PX-p_noshoe', sales_entry_record_id: '' },
    { record_id: 'p_yesterday', status: '已收款', amount: 999, method: '现金', received_at: at(17, 12), sales_entry_record_id: 'e1' },
    { record_id: 'p_unpaid', status: '未收款', amount: 88, method: '现金', received_at: at(18, 13), sales_entry_record_id: 'e1' },
  ],
  accessory_sale_rows: [
    { record_id: 'as_1', amount: 10, payment_record_id: 'p_paid' },
    { record_id: 'as_2', amount: 19, payment_record_id: 'p_noshoe' },
  ],
  orders: [
    {
      order_no: 'A-1', recorded_at: at(18, 9), payable_amount: 150, accessory_amount: 10,
      gift: '袜子×1', accessory: '鞋油×1、乳胶垫×1',
      payments: [
        { method: '微信扫码', amount: 100, status: '已收款', trade_direction: '收入' },
        { method: '抖音团购券', amount: 50, status: '待平台结算', trade_direction: '收入' },
      ],
      details: [
        { number: 'A|黑|男', product_record_id: 'recA', color: '黑', size: 40, actual_amount: 100, fulfillment_status: '已交付', sold_at: at(18, 9), category_name: '棉鞋', category_type: '男' },
        { number: 'B|白|女', product_record_id: 'recB', color: '白', size: 38, actual_amount: 30, fulfillment_status: '未交付', sold_at: at(18, 9), category_name: '单鞋', category_type: '女' },
        { number: 'C|红|女', product_record_id: 'recC', color: '红', size: 39, actual_amount: 20, fulfillment_status: '已退货', sold_at: at(18, 9), category_name: '单鞋', category_type: '女' },
      ],
    },
    {
      order_no: 'A-2', recorded_at: at(17, 9), payable_amount: 99,
      payments: [{ method: '现金', amount: 99, status: '已收款', trade_direction: '收入' }],
      details: [{ number: 'D|黑|男', product_record_id: 'recD', color: '黑', size: 41, actual_amount: 99, fulfillment_status: '已交付', sold_at: at(17, 9), category_name: '布鞋', category_type: '男' }],
    },
  ],
});

test('AC-SQ1 营业总额含已收款+待平台结算，按支付方式分组，非鞋类计入总额', async () => {
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => fixture() }, now: () => TODAY });
  const data = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  assert.equal(data.summary.revenue, 169);
  assert.deepEqual(data.summary.accessory_sales, { amount: 29 }, '配品销售表：按关联收款汇总（普通单 + 独立配品）');
  assert.deepEqual(data.summary.payment_methods, [
    { method: '微信扫码', amount: 119, count: 2 },
    { method: '抖音团购券', amount: 50, count: 1 },
  ]);
  assert.deepEqual(data.summary.pending_methods, [
    { method: '抖音团购券', amount: 30, count: 1 },
  ], '没有收付日的待结算券只提示，不计入营业总额');
  assert.equal(data.summary.payment_methods[0].count, 2, '同一交易方式按 S交易明细行数计笔数');
});

test('AC-SQ1b 配品销售只算关联交易明细属于营业总额同一批收款的配品行', async () => {
  const data = fixture();
  data.accessory_sale_rows = [
    { record_id: 'a_paid', amount: 10, payment_record_id: 'p_paid' },
    { record_id: 'a_pending', amount: 5, payment_record_id: 'p_pending' },
    { record_id: 'a_pending_wait', amount: 7, payment_record_id: 'p_pending_wait' },
    { record_id: 'a_unpaid', amount: 15, payment_record_id: 'p_unpaid' },
    { record_id: 'a_yesterday', amount: 999, payment_record_id: 'p_yesterday' },
    { record_id: 'a_nopay', amount: 2, payment_record_id: 'missing_payment' },
    { record_id: 'a_nolink', amount: 3, payment_record_id: '' },
  ];
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => data }, now: () => TODAY });
  const result = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  assert.equal(result.summary.accessory_sales.amount, 15, '已收款 10 + 待平台结算有收付日 5；未收款/无收付日/区间外/无关联不计');
});

test('AC-SQ2 销售数量只算已交付/未交付，排除退货，并按品类/类别拆数量金额', async () => {
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => fixture() }, now: () => TODAY });
  const data = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  assert.equal(data.summary.delivered.count, 1);
  assert.equal(data.summary.undelivered.count, 1);
  assert.equal(data.summary.delivered.amount, 100);
  assert.equal(data.summary.undelivered.amount, 30);
  assert.deepEqual(Object.fromEntries(data.summary.by_category.map((row) => [row.name, [row.delivered_count, row.undelivered_count]])), {
    男: [1, 0], 女: [0, 1],
  });
  assert.deepEqual(Object.fromEntries(data.summary.by_type.map((row) => [row.name, [row.delivered_count, row.undelivered_count]])), {
    棉鞋: [1, 0], 单鞋: [0, 1],
  });
});

test('AC-SQ3 销售单区块按录单日筛选、总金额取销售主表，明细保留全部状态', async () => {
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => fixture() }, now: () => TODAY });
  const data = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  assert.deepEqual(data.orders.map((order) => order.order_no), ['A-1']);
  assert.equal(data.orders[0].total_amount, 150);
  assert.equal(data.orders[0].gift, '袜子×1');
  assert.equal(data.orders[0].accessory, '鞋油×1、乳胶垫×1');
  assert.equal(data.orders[0].accessory_amount, 10);
  assert.deepEqual(data.orders[0].details.map((detail) => detail.fulfillment_status), ['已交付', '未交付', '已退货']);
  assert.equal(data.orders[0].payments.length, 2);
});

test('AC-SQ4b recordId 优先：同货号同编号的两条记录不合并', async () => {
  const data = fixture();
  const base = data.orders[0].details[0];
  const makeDelivery = () => {
    data.orders = [
      { ...data.orders[0], order_no: 'A-1', details: [{ ...base, product_record_id: 'recA' }] },
      { ...data.orders[0], order_no: 'A-2', details: [{ ...base, product_record_id: 'recB' }] },
    ];
    return data;
  };
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => makeDelivery() }, now: () => TODAY });
  const result = await svc.getSalesQuery({
    from: '2026-11-18', to: '2026-11-18', productRecordId: 'recA',
  });
  assert.deepEqual(result.orders.map((order) => order.order_no), ['A-1'], '只返回选中 recordId 的订单');
});

test('AC-SQ4 货品筛选：保留包含该货品的整张订单，不裁剪其他明细，概览不改', async () => {
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => fixture() }, now: () => TODAY });
  const data = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18', productRecordId: 'recA' });
  assert.deepEqual(data.orders.map((order) => order.order_no), ['A-1'], '订单里只要有这个货品就保留整张订单');
  assert.deepEqual(data.orders[0].details.map((detail) => detail.number), ['A|黑|男', 'B|白|女', 'C|红|女'], '其他货品明细不能被裁掉');
  assert.equal(data.summary.revenue, 169, '经营概览仍按全部销售统计');
});

test('AC-SQ4c 概览配品销售读配品表，不受销售明细货品筛选影响', async () => {
  const data = fixture();
  data.accessory_sale_rows.push({ record_id: 'as_extra', amount: 50, payment_record_id: 'p_paid' });
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => data }, now: () => TODAY });
  const all = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  const filtered = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18', productRecordId: 'recA' });
  assert.equal(all.summary.accessory_sales.amount, 79, '配品表：10 + 19 + 本次新增 50');
  assert.equal(filtered.summary.accessory_sales.amount, 79, '选货品只筛订单列表，配品销售仍按同一配品表');
  assert.deepEqual(filtered.orders.map((order) => order.order_no), ['A-1']);
});

test('AC-SQ5 订单卡透传「录单人 / 售后人」：没售后人的订单是空串', async () => {
  const data = fixture();
  data.orders[0].sender = '赵瑞玲';
  data.orders[0].after_sales_by = '王颖、邯美皮鞋2号';
  data.orders[0].after_sales_type = ['换货'];
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => data }, now: () => TODAY });
  const out = await svc.getSalesQuery({ from: '2026-11-17', to: '2026-11-18' });
  const withPeople = out.orders.find((order) => order.order_no === 'A-1');
  assert.equal(withPeople.sender, '赵瑞玲');
  assert.equal(withPeople.after_sales_by, '王颖、邯美皮鞋2号');
  assert.deepEqual(withPeople.after_sales_type, ['换货'], '售后类型只透传值');
  const withoutPeople = out.orders.find((order) => order.order_no === 'A-2');
  assert.equal(withoutPeople.sender, '', '没录单人 ⇒ 空串，不拿别的补');
  assert.equal(withoutPeople.after_sales_by, '', '没售后人 ⇒ 空串，前端据此不渲染');
  assert.deepEqual(withoutPeople.after_sales_type, [], '没售后类型 ⇒ 空数组，前端据此不渲染');
});

test('AC-SQ7 营业净额 = 营业总额 − 退款；留存/未收款/待结算只做说明', async () => {
  const data = fixture();
  data.all_payments.push(
    { record_id: 'p_refund', status: '已退款', amount: 40, method: '微信扫码', received_at: at(18, 15), sales_entry_record_id: 'e1' },
    { record_id: 'p_retained', status: '已留存', amount: 20, method: '现金', received_at: at(18, 16), sales_entry_record_id: 'e1' },
    { record_id: 'p_unpaid2', status: '未收款', amount: 60, method: '现金', created_at: at(18, 17), sales_entry_record_id: 'e1' },
  );
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => data }, now: () => TODAY });
  const result = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  const s = result.summary;
  assert.equal(s.revenue, 169, '营业总额仍是毛额（条形图按它）');
  assert.equal(s.refund_amount, 40, '退款按收付日归区间');
  assert.equal(s.net_revenue, 129, '净额 = 毛额 − 退款');
  assert.deepEqual(s.retained, { amount: 20, count: 1 }, '留存款只做说明');
  assert.deepEqual(s.pending, { amount: 30, count: 1 }, '无收付日的待结算');
  assert.deepEqual(s.unpaid, { amount: 60, count: 1 }, '未收款按创建时间归区间');
  assert.deepEqual(s.payment_methods, [
    { method: '微信扫码', amount: 119, count: 2 },
    { method: '抖音团购券', amount: 50, count: 1 },
  ], '条形图保持毛额，不因退款变');
});

test('AC-SQ10 销售数量：已交付按交付日（含换货补发）+ 预定未交付按销售日', async () => {
  const at2 = (monthDay, hour = 10) => Date.parse(`2026-12-03T${String(hour).padStart(2, '0')}:00:00+08:00`);
  const data = fixture();
  data.delivered_details = [
    { record_id: 'd_new', fulfillment_status: '已交付', actual_amount: 100, sold_at: Date.parse('2026-11-18T09:00:00+08:00'), delivered_at: at2('12-03', 10), order_id: 'e1', order_recorded_at: Date.parse('2026-11-18T09:00:00+08:00'), order_after_sales_type: [] },
    { record_id: 'd_ex', fulfillment_status: '已交付', actual_amount: 80, sold_at: at2('12-03', 11), delivered_at: at2('12-03', 11), order_id: 'e3', order_recorded_at: Date.parse('2026-11-27T09:00:00+08:00'), order_after_sales_type: ['换货'] },
  ];
  data.all_details = [
    { record_id: 'd_reserved', fulfillment_status: '未交付', actual_amount: 60, sold_at: Date.parse('2026-12-03T09:30:00+08:00'), delivered_at: null },
  ];
  data.after_sales_details = [
    { record_id: 'd_returned', fulfillment_status: '已退货', actual_amount: 40, sold_at: Date.parse('2026-11-18T09:00:00+08:00'), delivered_at: at2('12-03', 12), order_id: 'e1', order_recorded_at: Date.parse('2026-11-18T09:00:00+08:00'), order_after_sales_type: ['退货'] },
  ];
  data.all_payments = [
    { record_id: 'p_refund', status: '已退款', amount: 40, method: '微信扫码', received_at: at2('12-03', 12), sales_entry_record_id: 'e1' },
    { record_id: 'p_retained', status: '已留存', amount: 20, method: '现金', received_at: at2('12-03', 13), sales_entry_record_id: 'e1' },
  ];
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => data }, now: () => TODAY });
  const result = await svc.getSalesQuery({ from: '2026-12-03', to: '2026-12-03' });
  assert.deepEqual(result.summary.delivered, { count: 2, amount: 180, exchange_count: 1 });
  assert.deepEqual(result.summary.undelivered, { count: 1, amount: 60 });
  // 2026-12-10：删掉旧算法兜底 ⇒ 没有流水就是 0（不再从明细/收款猜），并标记 unavailable。
  assert.deepEqual(result.summary.after_sales.returns, { orders: 0, items: 0, refund_amount: 0, retained_amount: 0 });
  assert.deepEqual(result.summary.after_sales.exchanges, { orders: 0, items: 0 });
  assert.equal(result.summary.after_sales.unavailable, true, '没有流水读取器 ⇒ 标记 unavailable');
  assert.deepEqual(result.summary.after_sales_rows, []);
});

test('AC-SQ10c 销售数量细分：已交付/未交付按交易类型，每个小类带金额；退货区只看退货', async () => {
  const data = fixture();
  data.delivered_details = [
    { record_id: 'd_spot', fulfillment_status: '已交付', actual_amount: 100, delivered_at: at(18, 10), sold_at: at(18, 9), trade_type: 'SALE_CASH', order_after_sales_type: [] },
    { record_id: 'd_pre', fulfillment_status: '已交付', actual_amount: 50, delivered_at: at(18, 11), sold_at: at(18, 9), trade_type: 'SALE_PREPAID', order_after_sales_type: [] },
    { record_id: 'd_ex', fulfillment_status: '已交付', actual_amount: 30, delivered_at: at(18, 12), sold_at: at(18, 9), trade_type: 'SALE_EXCHANGE', order_after_sales_type: ['换货'] },
  ];
  data.all_details = [
    ...data.delivered_details,
    { record_id: 'u_pre', fulfillment_status: '未交付', actual_amount: 60, delivered_at: null, sold_at: at(18, 9), trade_type: 'SALE_PREPAID', order_after_sales_type: [] },
    { record_id: 'u_ex', fulfillment_status: '未交付', actual_amount: 40, delivered_at: null, sold_at: at(18, 9), trade_type: 'SALE_EXCHANGE', order_after_sales_type: ['换货'] },
  ];
  const ledgerRows = [{ action: '退货', order_no: 'A-1', money: { action: '退款', amount: 40 } }];
  const svc = createSalesQueryService({
    gateway: {},
    deliveryRead: { listDeliveryData: async () => data },
    afterSalesLedgerRead: { listByCompletedAt: async () => ledgerRows },
    now: () => TODAY,
  });
  const result = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  const vb = result.summary.volume_breakdown;
  assert.deepEqual(vb.delivered, {
    spot: { count: 1, amount: 100 },
    prepaid: { count: 1, amount: 50 },
    exchange: { count: 1, amount: 30 },
  });
  assert.deepEqual(vb.undelivered, {
    prepaid: { count: 1, amount: 60 },
    exchange: { count: 1, amount: 40 },
  });
  assert.deepEqual(vb.returns, { count: 1, amount: 40 });
  const sum = (o) => Object.values(o).reduce((s, b) => ({ count: s.count + b.count, amount: s.amount + b.amount }), { count: 0, amount: 0 });
  assert.deepEqual(sum(vb.delivered), { count: result.summary.delivered.count, amount: result.summary.delivered.amount }, '已交付三类合计=已交付总数');
  assert.deepEqual(sum(vb.undelivered), { count: result.summary.undelivered.count, amount: result.summary.undelivered.amount }, '未交付两类合计=未交付总数');
  assert.equal(vb.returns.amount, result.summary.after_sales.returns.refund_amount, '退货区金额取退货退款金额');
});

test('AC-SQ10b 过滤读兜底返回整表时，已交付/预定拿走仍按交付日重筛', async () => {
  const data = fixture();
  data.delivered_details = [
    { record_id: 'd_in', fulfillment_status: '已交付', actual_amount: 100, delivered_at: at(18, 10), sold_at: at(17, 9), trade_type: 'SALE_CASH', category_type: '男', category_name: '棉鞋', order_after_sales_type: [] },
    { record_id: 'd_out', fulfillment_status: '已交付', actual_amount: 999, delivered_at: at(17, 10), sold_at: at(17, 9), trade_type: 'SALE_CASH', category_type: '男', category_name: '棉鞋', order_after_sales_type: [] },
    { record_id: 'p_in', fulfillment_status: '已交付', actual_amount: 200, delivered_at: at(18, 11), sold_at: at(17, 9), trade_type: 'SALE_PREPAID', category_type: '女', category_name: '单鞋', order_after_sales_type: [] },
    { record_id: 'p_out', fulfillment_status: '已交付', actual_amount: 500, delivered_at: at(17, 11), sold_at: at(17, 9), trade_type: 'SALE_PREPAID', category_type: '女', category_name: '单鞋', order_after_sales_type: [] },
  ];
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => data }, now: () => TODAY });
  const out = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  assert.deepEqual({ count: out.summary.delivered.count, amount: out.summary.delivered.amount }, { count: 2, amount: 300 });
  assert.deepEqual({ count: out.summary.preorder_taken.count, amount: out.summary.preorder_taken.amount }, { count: 1, amount: 200 });
  assert.deepEqual(Object.fromEntries(out.summary.by_category.map((row) => [row.name, [row.delivered_count, row.delivered_amount]])), { 男: [1, 100], 女: [1, 200] });
});

test('AC-SQ13 售后流水按售后完成日读取，并覆盖售后数量/金额', async () => {
  const calls = [];
  const ledgerRows = [
    { action: '退货', order_no: 'A-1', money: { action: '退款', amount: 40 } },
    { action: '退货', order_no: 'A-2', money: { action: '留存', amount: 20 } },
    { action: '换货', order_no: 'A-1', money: { action: '补差价', amount: 10 } },
  ];
  const svc = createSalesQueryService({
    gateway: {},
    deliveryRead: { listDeliveryData: async () => fixture() },
    afterSalesLedgerRead: {
      listByCompletedAt: async (range) => { calls.push(range); return ledgerRows; },
    },
    now: () => TODAY,
  });
  const data = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  assert.deepEqual(calls[0], { from: '2026-11-18', to: '2026-11-18', today: '2026-11-18' });
  assert.deepEqual(data.summary.after_sales_rows, ledgerRows);
  assert.deepEqual(data.summary.after_sales.returns, {
    orders: 2, items: 2, refund_amount: 40, retained_amount: 20,
  });
  assert.deepEqual(data.summary.after_sales.exchanges, { orders: 1, items: 1 });
  assert.equal(data.summary.after_sales.unavailable, false, '流水读到了 ⇒ 可用');
});

test('AC-SQ14 售后流水读取失败 ⇒ 不猜数字：0 + unavailable（不再退回旧口径）', async () => {
  const svc = createSalesQueryService({
    gateway: {},
    deliveryRead: { listDeliveryData: async () => fixture() },
    afterSalesLedgerRead: { listByCompletedAt: async () => { throw new Error('feishu timeout'); } },
    now: () => TODAY,
  });
  const data = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  assert.equal(data.summary.after_sales.unavailable, true);
  assert.deepEqual(data.summary.after_sales.returns, { orders: 0, items: 0, refund_amount: 0, retained_amount: 0 });
  assert.deepEqual(data.summary.after_sales.exchanges, { orders: 0, items: 0 });
  assert.deepEqual(data.summary.after_sales_rows, []);
});

test('AC-SQ15 源码哨兵：售后统计只认「售后流水」，不得再回到 after_sales_details 兜底', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/services/salesQueryService.js'), 'utf8');
  assert.doesNotMatch(src, /after_sales_details/, '销售查询不得再读 after_sales_details 做售后统计');
  assert.match(src, /afterSalesUnavailable = true/, '读失败必须标记 unavailable（不能静默猜数字）');
});
test('AC-SQ16 预定拿走：只取预定明细（含已退货），按交付日从新到旧', async () => {
  const at3 = (text) => Date.parse(text);
  const data = fixture();
  data.delivered_details = [
    { record_id: 'd_pre', order_id: 'e1', order_no: 'XSD-A', number: '832-607', color: '黑色', size: 38,
      fulfillment_status: '已交付', actual_amount: 269, trade_type: 'SALE_PREPAID',
      sold_at: at3('2026-12-04T09:56:00+08:00'), delivered_at: at3('2026-12-09T22:58:00+08:00') },
    { record_id: 'd_cash', order_id: 'e1', order_no: 'XSD-A', number: 'X1', color: '黑色', size: 39,
      fulfillment_status: '已交付', actual_amount: 320, trade_type: 'SALE_CASH',
      sold_at: at3('2026-12-04T09:56:00+08:00'), delivered_at: at3('2026-12-09T22:58:00+08:00') },
    { record_id: 'd_ret', order_id: 'e2', order_no: 'XSD-B', number: '5689', color: '黑色', size: 40,
      fulfillment_status: '已退货', actual_amount: 298, trade_type: 'SALE_PREPAID',
      sold_at: at3('2026-11-25T15:40:00+08:00'), delivered_at: at3('2026-11-28T18:10:00+08:00') },
  ];
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => data }, now: () => TODAY });
  const out = await svc.getSalesQuery({ from: '2026-11-28', to: '2026-12-09' });
  const pre = out.summary.preorder_taken;
  assert.equal(pre.count, 2, '两条预定（含已退货）；现货不进');
  assert.equal(pre.amount, 567, '269 + 298');
  assert.deepEqual(pre.rows.map((row) => row.order_no), ['XSD-A', 'XSD-B'], '按交付日从新到旧');
  assert.equal(pre.rows[0].sold_at, at3('2026-12-04T09:56:00+08:00'), '预定时间用明细销售日');
  assert.equal(pre.rows[1].status, '已退货', '退货的也要列并带状态');
});
test('AC-SQ19 已抵扣不计入营业总额（留存被消费不是新收入）', async () => {
  const data = fixture();
  data.all_payments.push(
    { record_id: 'p_deducted', status: '已抵扣', amount: 79, method: '', received_at: at(18, 30), sales_entry_record_id: 'e1' },
  );
  const svc = createSalesQueryService({ gateway: {}, deliveryRead: { listDeliveryData: async () => data }, now: () => TODAY });
  const result = await svc.getSalesQuery({ from: '2026-11-18', to: '2026-11-18' });
  assert.equal(result.summary.revenue, 169, '已抵扣不是现金收入，不计入营业总额');
  assert.equal(result.summary.net_revenue, 169, '净额也不变');
  assert.deepEqual(result.summary.retained, { amount: 0, count: 0 }, '已抵扣不再是留存款');
});
