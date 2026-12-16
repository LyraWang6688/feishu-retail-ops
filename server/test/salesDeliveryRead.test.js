'use strict';

/**
 * 「销售 · 交割单」真实只读数据（`SalesFollowupService.listDeliveryData`）验收。
 *
 * 口径（2026-10-29 业务负责人定稿）：
 *   · 判断只看 销售明细（履约状态）+ 收款明细（收款状态），按销售单号关联；
 *   · 销售主表只用于把两边统一到「销售单号」；货品信息/颜色/尺码/交易方式只用于显示；
 *   · 只读，不写任何表。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSalesDeliveryReadService } = require('../src/services/salesDeliveryReadService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { normalizeLinkFields } = require('./support/linkReadShape');

const table = (key) => V1_BITABLE_SCHEMA.tables[key];

const fakeGateway = (records) => ({
  listAll: async (key) => (records[key] || []).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) })),
  getBatch: async (key, ids) => (records[key] || []).filter((row) => ids.includes(row.record_id)).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) })),
  listFields: async (key) => (key === 'product' ? [{ field_name: '类别', property: { options: [
    { id: 'optYH4QVvz', name: '男' },
    { id: 'opthipbNy3', name: '女' },
  ] } }] : []),
  table,
});

const baseRecords = () => ({
  salesEntry: [{ record_id: 'order_1', fields: { 销售单号: 'XSD-1', 录单日: '2026-10-19T09:00:00+08:00', 总金额: 100 } }],
  salesDetail: [{
    record_id: 'detail_1',
    fields: {
      销售单号: [{ record_ids: ['order_1'] }], 编号: [{ record_ids: ['product_1'] }], 尺码: [{ record_ids: ['size_41'] }],
      履约状态: '未交付', 库存数量: 1, 实收金额: 100, 销售日: '2026-10-18T10:00:00+08:00',
      交易类型: [{ record_ids: ['behavior_prepaid'] }],
    },
  }],
  behavior: [{ record_id: 'behavior_prepaid', fields: { 行为名称: '预定', 行为编码: 'SALE_PREPAID' } }],
  paymentRecord: [
    { record_id: 'pay_1', fields: { 关联销售单: [{ record_ids: ['order_1'] }], 支付方式: [{ record_ids: ['method_1'] }], 交易金额: 40, 钱款状态: '已收款' } },
    { record_id: 'pay_2', fields: { 关联销售单: [{ record_ids: ['order_1'] }], 支付方式: [{ record_ids: ['method_2'] }], 交易金额: 60, 钱款状态: '未收款' } },
  ],
  product: [{ record_id: 'product_1', fields: { 货号: 'XHB8095', 颜色: [{ record_ids: ['color_1'] }] } }],
  color: [{ record_id: 'color_1', fields: { 颜色: '黑色' } }],
  sizeManagement: [{ record_id: 'size_41', fields: { 尺码: 41 } }],
  paymentMethod: [
    { record_id: 'method_1', fields: { 交易方式: '微信扫码' } },
    { record_id: 'method_2', fields: { 交易方式: '现金' } },
  ],
});

test('AC-DR1 真实只读：销售明细 + 收款明细 → 页面订单形状（货号/颜色/尺码/金额/交易方式）', async () => {
  const service = createSalesDeliveryReadService({ gateway: fakeGateway(baseRecords()) });
  const data = await service.listDeliveryData();
  assert.deepEqual(data.methods.sort(), ['微信扫码', '现金'].sort());
  assert.equal(data.orders.length, 1);
  const [order] = data.orders;
  assert.equal(order.order_no, 'XSD-1');
  assert.equal(order.sales_entry_record_id, 'order_1');
  assert.equal(order.recorded_at, '2026-10-19T09:00:00+08:00');
  assert.equal(order.details.length, 1);
  assert.deepEqual({
    product: order.details[0].product,
    product_record_id: order.details[0].product_record_id,
    color: order.details[0].color,
    size: order.details[0].size,
    fulfillment_status: order.details[0].fulfillment_status,
    trade_type: order.details[0].trade_type,
    trade_type_label: order.details[0].trade_type_label,
    stock_quantity: order.details[0].stock_quantity,
  }, {
    product: 'XHB8095', // 货品信息.货号（不是 编号 公式）
    product_record_id: 'product_1',
    color: '黑色',
    size: 41,
    fulfillment_status: '未交付',
    trade_type: 'SALE_PREPAID',
    trade_type_label: '预定',
    stock_quantity: 1,
  });
  assert.deepEqual(order.payments.map((payment) => [payment.status, payment.amount, payment.method]), [
    ['已收款', 40, '微信扫码'],
    ['未收款', 60, '现金'],
  ]);
  // 业务负责人 2026-10-29：应付 = 销售主表.总金额；待付 = 未收款合计。
  assert.equal(order.payable_amount, 100);
  assert.equal(order.pending_amount, 60);
});

test('AC-DR1b 已留存单独汇总为 retained_amount，不混进 pending_amount', async () => {
  const records = baseRecords();
  records.paymentRecord.push({
    record_id: 'pay_retained',
    fields: { 关联销售单: [{ record_ids: ['order_1'] }], 交易金额: 30, 钱款状态: '已留存' },
  });
  const data = await createSalesDeliveryReadService({ gateway: fakeGateway(records) }).listDeliveryData();
  assert.equal(data.orders[0].pending_amount, 60);
  assert.equal(data.orders[0].retained_amount, 30);
});

test('AC-DR1c 同一条收款关联两张销售单：两张单都能读到这笔钱', async () => {
  const records = baseRecords();
  records.salesEntry.push({ record_id: 'order_2', fields: { 销售单号: 'XSD-2', 录单日: '2026-10-20T09:00:00+08:00', 总金额: 200 } });
  records.salesDetail.push({ record_id: 'detail_2', fields: { 销售单号: [{ record_ids: ['order_2'] }], 编号: [{ record_ids: ['product_1'] }], 尺码: [{ record_ids: ['size_41'] }], 履约状态: '已交付', 实收金额: 200 } });
  records.paymentRecord = [{ record_id: 'pay_both', fields: { 关联销售单: [{ record_ids: ['order_1', 'order_2'] }], 交易金额: 79, 钱款状态: '已收款' } }];
  const data = await createSalesDeliveryReadService({ gateway: fakeGateway(records) }).listDeliveryData();
  assert.equal(data.orders.length, 2);
  assert.equal(data.orders.every((order) => order.payments.some((payment) => payment.record_id === 'pay_both')), true);
});

test('AC-DR2 同一销售单号（不同销售主表记录）合并成一组（业务口径）', async () => {
  const records = baseRecords();
  records.salesEntry = [
    { record_id: 'order_1', fields: { 销售单号: 'XSD-SAME' } },
    { record_id: 'order_2', fields: { 销售单号: 'XSD-SAME' } },
  ];
  records.salesDetail.push({
    record_id: 'detail_2',
    fields: { 销售单号: [{ record_ids: ['order_2'] }], 编号: [{ record_ids: ['product_2'] }], 尺码: [{ record_ids: ['size_42'] }], 履约状态: '已交付', 实收金额: 200, 销售日: '2026-10-19T10:00:00+08:00' },
  });
  records.paymentRecord.push({ record_id: 'pay_3', fields: { 关联销售单: [{ record_ids: ['order_2'] }], 支付方式: [{ record_ids: ['method_1'] }], 交易金额: 200, 钱款状态: '已收款' } });
  records.product.push({ record_id: 'product_2', fields: { 货号: 'QPL-8957', 颜色: ['color_2'] } });
  records.color.push({ record_id: 'color_2', fields: { 颜色: '咖色' } });
  records.sizeManagement.push({ record_id: 'size_42', fields: { 尺码: 42 } });

  const data = await createSalesDeliveryReadService({ gateway: fakeGateway(records) }).listDeliveryData();
  assert.equal(data.orders.length, 1, '同一销售单号必须合并成一组');
  assert.equal(data.orders[0].order_no, 'XSD-SAME');
  assert.equal(data.orders[0].details.length, 2);
  assert.equal(data.orders[0].payments.length, 3);
});

test('AC-DR12 销售查询读表遇到 1254607 ⇒ 关键读重试后成功', async () => {
  let filterCalls = 0;
  const transient = Object.assign(new Error('Request failed with status code 400'), {
    response: { status: 400, data: { code: 1254607, msg: 'Data not ready, please try again later' } },
  });
  const gateway = {
    table,
    listByFilter: async () => {
      filterCalls += 1;
      if (filterCalls === 1) throw transient;
      return [];
    },
    listAll: async () => [],
    getBatch: async () => [],
  };
  const service = createSalesDeliveryReadService({
    gateway,
    paymentMethods: { listWithVouchers: async () => ({ ok: true, items: [] }) },
    sleep: async () => {},
  });
  const data = await service.listDeliveryData({ query: true, from: '2026-11-20', to: '2026-11-23' });
  assert.equal(data.orders.length, 0);
  assert.ok(filterCalls >= 2, '第一次 1254607 后必须重试');
});

test('AC-DR3 只读：不调用任何写入方法', async () => {
  const writes = [];
  const gateway = {
    ...fakeGateway(baseRecords()),
    create: (...args) => { writes.push(['create', ...args]); },
    update: (...args) => { writes.push(['update', ...args]); },
    delete: (...args) => { writes.push(['delete', ...args]); },
  };
  await createSalesDeliveryReadService({ gateway }).listDeliveryData();
  assert.deepEqual(writes, []);
});

test('AC-DR4 只批量取被引用记录：货品/颜色/尺码不再整表 listAll', async () => {
  const calls = { listAll: {}, getBatch: {} };
  const records = baseRecords();
  const gateway = {
    listAll: async (key) => { calls.listAll[key] = (calls.listAll[key] || 0) + 1; return records[key] || []; },
    getBatch: async (key, ids) => {
      calls.getBatch[key] = calls.getBatch[key] || { calls: 0, requested: 0 };
      calls.getBatch[key].calls += 1;
      calls.getBatch[key].requested += ids.length;
      return (records[key] || []).filter((row) => ids.includes(row.record_id));
    },
    table,
  };
  const service = createSalesDeliveryReadService({ gateway });
  await service.listDeliveryData();
  await service.listDeliveryData();
  assert.equal(calls.listAll.product, undefined, '货品信息整表 listAll 0 次');
  assert.equal(calls.listAll.color, undefined, '颜色管理整表 listAll 0 次');
  assert.equal(calls.listAll.sizeManagement, undefined, '尺码管理整表 listAll 0 次');
  assert.equal(calls.getBatch.product.calls, 2, '两次读取各一次 batch_get');
  assert.equal(calls.getBatch.product.requested, 2, '只请求被引用的 1 个货品 × 2 次');
  assert.equal(calls.getBatch.color.calls, 2);
  assert.equal(calls.getBatch.color.requested, 2);
  assert.equal(calls.getBatch.sizeManagement.calls, 2);
  assert.equal(calls.getBatch.sizeManagement.requested, 2);
  assert.equal(calls.listAll.salesEntry, 2, '销售主表是业务数据，每次读');
  assert.equal(calls.listAll.salesDetail, 2, '销售明细是业务数据，每次读');
  assert.equal(calls.listAll.paymentRecord, 2, '收款明细是业务数据，每次读');
});

test('AC-DR9 销售查询字段：类别选项 ID 映射为文字，编号富文本转字符串', async () => {
  const records = baseRecords();
  records.salesDetail[0].fields['类别'] = ['opthipbNy3'];
  records.salesDetail[0].fields['品类'] = [{ text: '休闲棉鞋', type: 'text' }];
  records.product[0].fields['编号'] = { type: 1, value: [{ text: 'XHB8095|黑色|女', type: 'text' }] };
  records.salesEntry[0].fields['销售明细'] = [{ record_ids: ['detail_1'] }];
  records.salesEntry[0].fields['收款明细'] = [{ record_ids: ['pay_1', 'pay_2'] }];
  const data = await createSalesDeliveryReadService({ gateway: fakeGateway(records) }).listDeliveryData({ query: true });
  assert.equal(data.orders[0].details[0].category_type, '女');
  assert.equal(data.orders[0].details[0].category_name, '休闲棉鞋');
  assert.equal(data.orders[0].details[0].number, 'XHB8095|黑色|女');
});

test('AC-DR10 销售查询订单区块只认主表关联；未关联明细只进 all_details（数量仍可统计）', async () => {
  const records = baseRecords();
  records.salesEntry[0].fields['销售明细'] = [{ record_ids: ['detail_1'] }];
  records.salesEntry[0].fields['收款明细'] = [{ record_ids: ['pay_1'] }];
  records.salesDetail.push({
    record_id: 'detail_orphan',
    fields: {
      销售单号: [{ record_ids: ['order_1'] }], 编号: [{ record_ids: ['product_1'] }], 尺码: [{ record_ids: ['size_41'] }],
      履约状态: '已交付', 实收金额: 80, 销售日: '2026-10-18T11:00:00+08:00',
      类别: ['opthipbNy3'], 品类: [{ text: '休闲棉鞋', type: 'text' }],
    },
  });
  const data = await createSalesDeliveryReadService({ gateway: fakeGateway(records) }).listDeliveryData({ query: true });
  assert.equal(data.orders.length, 1);
  assert.equal(data.orders[0].details.length, 1, '主表只关联 detail_1');
  assert.equal(data.all_details.length, 2, '未关联明细仍在 all_details，供销售数量统计');
});

test('AC-DR11 销售查询把日期下推：主表/明细/收款走 listByFilter，并带字段裁剪', async () => {
  const records = baseRecords();
  records.salesEntry[0].fields['销售明细'] = [{ record_ids: ['detail_1'] }];
  records.salesEntry[0].fields['收款明细'] = [{ record_ids: ['pay_1'] }];
  const calls = [];
  const gateway = {
    ...fakeGateway(records),
    listByFilter: async (key, filter, options = {}) => {
      calls.push({ key, filter, fields: options.fieldNames || [] });
      return (records[key] || []).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) }));
    },
  };
  await createSalesDeliveryReadService({ gateway }).listDeliveryData({
    query: true, from: '2026-10-18', to: '2026-10-19', today: '2026-10-19',
  });
  const keys = calls.map((call) => call.key);
  assert.equal(keys.filter((key) => key === 'salesEntry').length, 1);
  assert.equal(keys.filter((key) => key === 'salesDetail').length, 2, '销售日 + 交付日两路明细（销售数量按交付日）');
  assert.equal(keys.filter((key) => key === 'paymentRecord').length, 1, '收付日 + 创建时间合并成一次 OR');
  const paymentCall = calls.find((call) => call.key === 'paymentRecord');
  assert.match(paymentCall.filter, /^OR\(AND\(CurrentValue\.\[/, '收款必须是一条 OR 公式');
  for (const call of calls) {
    if (call.key !== 'paymentRecord') assert.match(call.filter, /^AND\(CurrentValue\.\[/);
    assert.ok(call.fields.length > 0, '过滤读也必须带 fieldNames');
  }
});

test('AC-DR13 销售查询必须读取主表赠品 / 配品字段', async () => {
  const records = baseRecords();
  records.salesEntry[0].fields['销售明细'] = [{ record_ids: ['detail_1'] }];
  records.salesEntry[0].fields['收款明细'] = [{ record_ids: ['pay_1'] }];
  records.salesEntry[0].fields['赠品说明'] = '袜子×1';
  records.salesEntry[0].fields['配品'] = '鞋油×1';
  records.salesEntry[0].fields['配品总额'] = 10;
  // 2026-12-10：主表备注也要读出来（卡片上显示在赠品/配品下面）。
  records.salesEntry[0].fields['备注'] = '客户要求鞋盒压扁';
  const calls = [];
  const gateway = {
    ...fakeGateway(records),
    listByFilter: async (key, filter, options = {}) => {
      calls.push({ key, fields: options.fieldNames || [] });
      return (records[key] || []).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) }));
    },
  };
  const data = await createSalesDeliveryReadService({ gateway }).listDeliveryData({
    query: true, from: '2026-10-18', to: '2026-10-19', today: '2026-10-19',
  });
  const salesEntryCall = calls.find((call) => call.key === 'salesEntry');
  assert.ok(salesEntryCall, '销售主表必须走过滤读');
  for (const field of ['赠品说明', '配品', '配品总额', '备注']) {
    assert.ok(salesEntryCall.fields.includes(field), `销售主表 fieldNames 缺少 ${field}`);
  }
  assert.equal(data.orders[0].gift, '袜子×1');
  assert.equal(data.orders[0].accessory, '鞋油×1');
  assert.equal(data.orders[0].accessory_amount, 10);
  assert.equal(data.orders[0].remark, '客户要求鞋盒压扁', '备注要透传给共用订单卡');
});

test('AC-DR14 订单卡读「录单人 / 售后人」：人员列多人用「、」连，且列进 fieldNames', async () => {
  const records = baseRecords();
  records.salesEntry[0].fields['销售明细'] = [{ record_ids: ['detail_1'] }];
  records.salesEntry[0].fields['收款明细'] = [{ record_ids: ['pay_1'] }];
  records.salesEntry[0].fields['录单人'] = [{ id: 'ou_a', name: '赵瑞玲' }];
  records.salesEntry[0].fields['售后人'] = [{ id: 'ou_b', name: '王颖' }, { id: 'ou_c', name: '邯美皮鞋2号' }];
  const calls = [];
  const gateway = {
    ...fakeGateway(records),
    listByFilter: async (key, filter, options = {}) => {
      calls.push({ key, fields: options.fieldNames || [] });
      return (records[key] || []).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) }));
    },
  };
  const data = await createSalesDeliveryReadService({ gateway }).listDeliveryData({
    query: true, from: '2026-10-18', to: '2026-10-19', today: '2026-10-19',
  });
  assert.equal(data.orders[0].sender, '赵瑞玲');
  assert.equal(data.orders[0].after_sales_by, '王颖、邯美皮鞋2号', '多人用「、」连');
  const salesEntryCall = calls.find((call) => call.key === 'salesEntry');
  for (const field of ['录单人', '售后人']) {
    assert.ok(salesEntryCall.fields.includes(field), `销售主表 fieldNames 缺少 ${field}`);
  }
});

test('AC-DR15 没有售后人的订单：after_sales_by 是空串（前端据此不渲染这一项）', async () => {
  const records = baseRecords();
  records.salesEntry[0].fields['录单人'] = [{ name: '赵瑞鹏' }];
  const data = await createSalesDeliveryReadService({ gateway: fakeGateway(records) }).listDeliveryData();
  assert.equal(data.orders[0].sender, '赵瑞鹏');
  assert.equal(data.orders[0].after_sales_by, '');
});

test('AC-DR16 销售查询读 S交易明细必须带「交易明细ID」（独立配品单只认它）', async () => {
  const records = baseRecords();
  records.salesEntry[0].fields['销售明细'] = [{ record_ids: ['detail_1'] }];
  records.salesEntry[0].fields['收款明细'] = [{ record_ids: ['pay_1'] }];
  records.paymentRecord.push({
    record_id: 'pay_px',
    fields: { 交易金额: 19, 钱款状态: '已收款', 交易明细ID: 'PX-20261018-0001', 收付日: '2026-10-18T12:00:00+08:00' },
  });
  const calls = [];
  const gateway = {
    ...fakeGateway(records),
    listByFilter: async (key, filter, options = {}) => {
      calls.push({ key, fields: options.fieldNames || [] });
      return (records[key] || []).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) }));
    },
  };
  const data = await createSalesDeliveryReadService({ gateway }).listDeliveryData({
    query: true, from: '2026-10-18', to: '2026-10-19', today: '2026-10-19',
  });
  const paymentCalls = calls.filter((call) => call.key === 'paymentRecord');
  assert.ok(paymentCalls.length > 0, 'S交易明细必须走过滤读');
  for (const call of paymentCalls) {
    assert.ok(call.fields.includes('交易明细ID'), 'S交易明细 fieldNames 缺少「交易明细ID」');
  }
  const px = data.all_payments.find((payment) => payment.receipt_id === 'PX-20261018-0001');
  assert.ok(px, 'all_payments 要带出交易明细ID（独立配品单靠它识别）');
  assert.equal(px.sales_entry_record_id, '', '独立配品单没有关联销售单');
});

test('AC-DR17 🔴 S交易明细字段白名单必须含 receiptId（再删掉 ⇒ 独立配品单永远不算）', () => {
  const { TABLE_FIELD_KEYS } = require('../src/config/salesDeliveryPage');
  assert.ok(TABLE_FIELD_KEYS.paymentRecord.includes('receiptId'));
  assert.ok(TABLE_FIELD_KEYS.paymentRecord.includes('createdTime'), '待平台结算还要按创建时间归区间');
});

test('AC-DR18 销售明细：录单日选单 → 主表关联的全部子行（换货新行/退款不因日期被丢）', async () => {
  const records = baseRecords();
  records.salesEntry = [{
    record_id: 'order_2',
    fields: {
      销售单号: 'XSD-2',
      录单日: '2026-11-27T09:00:00+08:00',
      总金额: 1180,
      售后类型: ['换货'],
      销售明细: [{ record_ids: ['detail_old', 'detail_new'] }],
      收款明细: [{ record_ids: ['pay_refund'] }],
    },
  }];
  records.salesDetail = [
    { record_id: 'detail_old', fields: {
      销售单号: [{ record_ids: ['order_2'] }], 编号: [{ record_ids: ['product_1'] }],
      尺码: [{ record_ids: ['size_41'] }], 履约状态: '已退货', 实收金额: 714,
      销售日: '2026-11-27T09:00:00+08:00', 交付日: Date.parse('2026-11-27T15:02:00+08:00'),
    } },
    { record_id: 'detail_new', fields: {
      销售单号: [{ record_ids: ['order_2'] }], 编号: [{ record_ids: ['product_1'] }],
      尺码: [{ record_ids: ['size_41'] }], 履约状态: '已换货', 实收金额: 466,
      销售日: '2026-12-03T14:20:00+08:00', 交付日: Date.parse('2026-12-03T14:20:00+08:00'),
    } },
  ];
  records.paymentRecord = [{
    record_id: 'pay_refund',
    fields: {
      关联销售单: [{ record_ids: ['order_2'] }], 支付方式: [{ record_ids: ['method_1'] }],
      交易金额: 466, 钱款状态: '已退款', 收支方向: '退回', 收付日: '2026-12-03T14:20:00+08:00',
    },
  }];
  const base = fakeGateway(records);
  // 模拟飞书日期过滤：主表/明细只回区间内的行，交易区间内为 0
  const gateway = {
    ...base,
    listByFilter: async (key) => {
      if (key === 'salesEntry') return [records.salesEntry[0]];
      if (key === 'salesDetail') return [records.salesDetail[0]];
      return [];
    },
  };
  const data = await createSalesDeliveryReadService({ gateway }).listDeliveryData({
    query: true, from: '2026-11-27', to: '2026-11-27', today: '2026-12-03',
  });
  assert.equal(data.orders.length, 1);
  assert.deepEqual(data.orders[0].details.map((detail) => detail.record_id).sort(),
    ['detail_new', 'detail_old'], '关联里的换货新行必须出现');
  assert.equal(data.orders[0].payments.length, 1, '关联里的退款必须出现');
  assert.equal(data.orders[0].payments[0].trade_direction, '退回');
  assert.deepEqual(data.orders[0].after_sales_type, ['换货'], '售后类型透传（只给值）');
  assert.equal(data.orders[0].details.find((detail) => detail.record_id === 'detail_new').delivered_at,
    Date.parse('2026-12-03T14:20:00+08:00'), '交付日透传');
  // 统计口径不动：all_details / all_payments 仍是日期过滤结果
  assert.deepEqual(data.all_details.map((row) => row.record_id), ['detail_old']);
  assert.equal(data.all_payments.length, 0);
});

test('AC-DR11 ⭐ 没传日期范围时默认走筛选读（不再整表 listAll）', async () => {
  const calls = { listAll: {}, listByFilter: {} };
  const records = baseRecords();
  const gateway = {
    listAll: async (key) => { calls.listAll[key] = (calls.listAll[key] || 0) + 1; return records[key] || []; },
    listByFilter: async (key) => { calls.listByFilter[key] = (calls.listByFilter[key] || 0) + 1; return records[key] || []; },
    getBatch: async (key, ids) => (records[key] || []).filter((row) => ids.includes(row.record_id)),
    table,
  };
  const service = createSalesDeliveryReadService({ gateway });
  await service.listDeliveryData();
  assert.equal(calls.listByFilter.salesEntry, 1, '销售主表必须走筛选读');
  assert.equal(calls.listByFilter.salesDetail, 1, '销售明细必须走筛选读');
  assert.ok((calls.listByFilter.paymentRecord || 0) >= 1, '收款明细必须走筛选读');
  assert.equal(calls.listAll.salesEntry, undefined, '销售主表不许整表读');
  assert.equal(calls.listAll.salesDetail, undefined, '销售明细不许整表读');
  assert.equal(calls.listAll.paymentRecord, undefined, '收款明细不许整表读');
});
test('AC-DR15 销售明细读必须带「交易类型」：预定行的 trade_type 要透传到订单卡', async () => {
  const records = baseRecords();
  records.salesEntry[0].fields['销售明细'] = [{ record_ids: ['detail_1'] }];
  records.salesEntry[0].fields['收款明细'] = [{ record_ids: ['pay_1'] }];
  const calls = [];
  const gateway = {
    ...fakeGateway(records),
    listByFilter: async (key, filter, options = {}) => {
      calls.push({ key, fields: options.fieldNames || [] });
      return (records[key] || []).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) }));
    },
  };
  const data = await createSalesDeliveryReadService({ gateway }).listDeliveryData({
    query: true, from: '2026-10-18', to: '2026-10-19', today: '2026-10-19',
  });
  const detailCalls = calls.filter((call) => call.key === 'salesDetail');
  assert.ok(detailCalls.length > 0, '明细必须走过滤读');
  for (const call of detailCalls) {
    assert.ok(call.fields.includes('交易类型'), '销售明细 fieldNames 缺少「交易类型」（预定标签会丢）');
  }
  assert.equal(data.orders[0].details[0].trade_type, 'SALE_PREPAID', '预定行必须透传 SALE_PREPAID');
  assert.equal(data.orders[0].details[0].trade_type_label, '预定');
});

test('AC-DR19 销售查询读「配品销售」表：金额 + 交易明细 → payment_record_id', async () => {
  const AF = table('accessorySale').fields;
  const { TABLE_FIELD_KEYS } = require('../src/config/salesDeliveryPage');
  assert.deepEqual(TABLE_FIELD_KEYS.accessorySale, ['amount', 'payment']);
  const records = baseRecords();
  records.accessorySale = [
    { record_id: 'as_1', fields: { [AF.amount]: 12.5, [AF.payment]: [{ record_ids: ['pay_1'] }] } },
    { record_id: 'as_2', fields: { [AF.amount]: '8', [AF.payment]: [{ record_ids: ['pay_2'] }] } },
  ];
  const data = await createSalesDeliveryReadService({ gateway: fakeGateway(records) }).listDeliveryData({
    query: true, from: '2026-10-18', to: '2026-10-19', today: '2026-10-19',
  });
  assert.deepEqual(data.accessory_sale_rows, [
    { record_id: 'as_1', amount: 12.5, payment_record_id: 'pay_1' },
    { record_id: 'as_2', amount: 8, payment_record_id: 'pay_2' },
  ]);
  const nonQuery = await createSalesDeliveryReadService({ gateway: fakeGateway(records) }).listDeliveryData();
  assert.equal('accessory_sale_rows' in nonQuery, false, '非销售查询模式无需带配品销售明细');
});
