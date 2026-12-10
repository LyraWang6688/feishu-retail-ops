'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public/workbench');

test('共享订单卡：赠品/配品区展示数量与配品金额', async () => {
  const { salesOrderCardHtml } = await import(pathToFileURL(path.join(PUBLIC, 'features/shared/salesOrderCard.js')).href);
  const html = salesOrderCardHtml({
    order_no: 'XSD-BENEFIT',
    total_amount: 100,
    gift: '袜子×2',
    accessory: '鞋油×1、乳胶垫×2',
    accessory_amount: 3,
    details: [{ record_id: 'd1', number: '8012|黑|男', size: 39, actual_amount: 100, fulfillment_status: '已交付' }],
  });
  assert.match(html, /sq-benefits/);
  assert.match(html, /赠品/);
  assert.match(html, /袜子×2/);
  assert.match(html, /配品/);
  assert.match(html, /鞋油×1、乳胶垫×2/);
  assert.doesNotMatch(html, /共 3 件/);
  assert.match(html, /¥3/);
});

test('共享订单卡：售后高亮/操作只落在命中明细，其他明细也展示', async () => {
  const { salesOrderCardHtml } = await import(pathToFileURL(path.join(PUBLIC, 'features/shared/salesOrderCard.js')).href);
  const html = salesOrderCardHtml({
    order_no: 'XSD-1', recorded_at: Date.parse('2026-10-29T10:00:00+08:00'),
    total_amount: 1280,
    payments: [{ method: '现金', amount: 1000, status: '已收款' }],
    details: [
      { record_id: 'd1', number: '8012|黑|男', size: 39, actual_amount: 399, fulfillment_status: '已交付' },
      { record_id: 'd2', number: '8013|白|女', size: 38, actual_amount: 482, fulfillment_status: '已交付' },
    ],
  }, { highlightDetailId: 'd1', actionDetailId: 'd1', actionHtml: '<button data-action="return">退货</button>', matchDetailId: 'd1' });
  assert.match(html, /sq-detail-highlight/);
  assert.match(html, /data-as-match="d1"/);
  assert.match(html, /8013|白|女/);
  assert.match(html, /data-action="return"/);
  const second = salesOrderCardHtml({ order_no: 'XSD-1', details: [{ record_id: 'd2' }] }, { highlightDetailId: 'd2' });
  assert.match(second, /sq-detail-highlight/);
  assert.doesNotMatch(second, /data-action="return"/);
});

test('客户往来紧凑卡：只保留货品和尺码，不显示金额与状态列', async () => {
  const { salesOrderCardHtml } = await import(pathToFileURL(path.join(PUBLIC, 'features/shared/salesOrderCard.js')).href);
  const html = salesOrderCardHtml({
    order_no: 'XSD-COMPACT', total_amount: 400,
    details: [{ record_id: 'd1', number: 'A1', color: '黑色', size: 39, actual_amount: 400, fulfillment_status: '未结清' }],
  }, { hideDetailAmount: true, hideDetailStatus: true, actionDetailId: 'd1', actionHtml: '<button>操作</button>' });
  assert.doesNotMatch(html, /sq-detail-amount/, '金额列不渲染');
  assert.doesNotMatch(html, /sq-status/, '状态列不渲染');
  assert.match(html, /A1/);
  assert.match(html, /39/);
  assert.match(html, /colspan="2"/, '操作行按实际列数合并');
});

test('共享订单卡：预定是整单标签（与售后类型同排），明细仍显示已交付/未交付', async () => {
  const { salesOrderCardHtml } = await import(pathToFileURL(path.join(PUBLIC, 'features/shared/salesOrderCard.js')).href);
  const html = salesOrderCardHtml({
    order_no: 'XSD-PREORDER', recorded_at: Date.parse('2026-12-04T10:00:00+08:00'), total_amount: 300,
    details: [
      { record_id: 'p1', number: 'A1', size: 40, actual_amount: 100, trade_type: 'SALE_PREPAID', fulfillment_status: '未交付' },
      { record_id: 'p2', number: 'A2', size: 41, actual_amount: 100, trade_type: 'SALE_PREPAID', fulfillment_status: '已交付' },
      { record_id: 'c1', number: 'A3', size: 42, actual_amount: 100, trade_type: 'SALE_CASH', fulfillment_status: '未交付' },
    ],
  });
  // 2026-12-10（业务负责人）：预定不盖掉状态 —— 状态位还是已交付/未交付。
  assert.equal((html.match(/sq-status preorder/g) || []).length, 0, '状态位不再替换成预定');
  assert.equal((html.match(/sq-status wait">未交付/g) || []).length, 2, '两条未交付照常显示');
  assert.equal((html.match(/sq-status ok">已交付/g) || []).length, 1, '已交付照常显示');
  // 整单一个「预定」chip，和售后类型同排。
  assert.match(html, /sq-after-type sq-after-type--preorder">预定</, '整单带一个预定标签');
  assert.equal((html.match(/>预定</g) || []).length, 1, '整单只出现一次');
});

test('共享订单卡：全现货单不带「预定」标签', async () => {
  const { salesOrderCardHtml } = await import(pathToFileURL(path.join(PUBLIC, 'features/shared/salesOrderCard.js')).href);
  const html = salesOrderCardHtml({
    order_no: 'XSD-CASH', recorded_at: Date.parse('2026-12-04T10:00:00+08:00'), total_amount: 100,
    details: [{ record_id: 'c1', number: 'A1', size: 40, actual_amount: 100, trade_type: 'SALE_CASH', fulfillment_status: '已交付' }],
  });
  assert.doesNotMatch(html, /sq-after-type--preorder/);
  assert.doesNotMatch(html, />预定</);
});
test('共享订单卡：售后类型（只显示值）/ 明细行交付时刻 / 退款负数 / 换货状态样式', async () => {
  const { salesOrderCardHtml } = await import(pathToFileURL(path.join(PUBLIC, 'features/shared/salesOrderCard.js')).href);
  const html = salesOrderCardHtml({
    order_no: 'XSD-20261127-0006',
    recorded_at: Date.parse('2026-11-27T14:32:00+08:00'),
    total_amount: 1180,
    after_sales_type: ['换货'],
    payments: [
      { method: '微信扫码', amount: 714, status: '已收款', trade_direction: '收入' },
      { method: '微信扫码', amount: 466, status: '已退款', trade_direction: '退回' },
    ],
    details: [
      { record_id: 'd_old', number: 'A123', size: 40, actual_amount: 714, fulfillment_status: '已退货', delivered_at: Date.parse('2026-11-27T15:02:00+08:00') },
      { record_id: 'd_new', number: 'A123', size: 40, actual_amount: 466, fulfillment_status: '已换货', delivered_at: Date.parse('2026-12-03T14:20:00+08:00') },
    ],
  });
  assert.doesNotMatch(html, /sq-person--delivery/, '卡头不再显示交付日 chip');
  assert.doesNotMatch(html, /售后类型/, '售后类型不加标签文字');
  assert.match(html, /sq-after-type/, '卡头要有售后类型');
  assert.match(html, /换货/, '直接显示售后类型的值');
  assert.match(html, /sq-detail-delivered-at/, '明细行保留自己的交付时刻');
  assert.match(html, /11-27 15:02/);
  assert.match(html, /12-03 14:20/);
  assert.match(html, /sq-pay-tag--refund/, '退款标签单独样式');
  assert.match(html, /−¥466/, '退款显示负数');
  assert.match(html, /sq-status back/, '已退货红');
  assert.match(html, /sq-status exchange/, '已换货单独样式');
});
test('共享订单卡：主表备注显示在赠品/配品下面；空备注不渲染', async () => {
  const { salesOrderCardHtml } = await import(pathToFileURL(path.join(PUBLIC, 'features/shared/salesOrderCard.js')).href);
  const order = {
    order_no: 'XSD-REMARK',
    total_amount: 100,
    gift: '袜子×1',
    accessory: '鞋油×1',
    accessory_amount: 10,
    remark: '客户要求鞋盒压扁',
    details: [{ record_id: 'd1', number: '8012|黑|男', size: 39, actual_amount: 100, fulfillment_status: '已交付' }],
  };
  const html = salesOrderCardHtml(order);
  assert.match(html, /data-sq-remark/);
  assert.match(html, /备注：/);
  assert.match(html, /客户要求鞋盒压扁/);
  // 顺序：赠品/配品区 → 备注（备注在最后）。
  assert.ok(html.indexOf('sq-benefits') < html.indexOf('data-sq-remark'), '备注必须在赠品/配品下面');

  const without = salesOrderCardHtml({ ...order, remark: '   ' });
  assert.doesNotMatch(without, /data-sq-remark/, '空备注整行不渲染');
});