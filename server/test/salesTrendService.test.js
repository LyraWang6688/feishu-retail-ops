'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSalesTrend } = require('../src/services/salesTrendService');

const at = (date) => date + 'T12:00:00+08:00';
const row = (extra) => ({ amount: 0, actual_amount: 0, ...extra });

test('销售趋势：营业指标按经营概览同一口径分日汇总', () => {
  const trend = buildSalesTrend({
    from: '2026-12-01', to: '2026-12-03',
    payments: [
      row({ received_at: at('2026-12-01'), amount: 100 }),
      row({ received_at: at('2026-12-02'), amount: 200 }),
      row({ received_at: at('2026-12-03'), amount: 40, sales_entry_record_id: '', receipt_id: 'PX-1' }),
    ],
    refundRows: [row({ received_at: at('2026-12-02'), amount: 30 })],
    retainedRows: [row({ received_at: at('2026-12-03'), amount: 10 })],
    unpaidRows: [row({ created_at: at('2026-12-01'), amount: 50 })],
    pendingRows: [row({ created_at: at('2026-12-02'), amount: 25 })],
    orders: [
      { recorded_at: at('2026-12-01'), accessory_amount: 12 },
      { recorded_at: at('2026-12-02'), accessory_amount: 8 },
    ],
    deliveredRows: [
      row({ delivered_at: at('2026-12-01'), actual_amount: 100, category_type: '鞋', category_name: '运动鞋' }),
    ],
    reservedRows: [
      row({ sold_at: at('2026-12-02'), actual_amount: 80, category_type: '鞋', category_name: '休闲鞋' }),
    ],
    afterSalesRows: [
      { action: '退货', order_no: 'A1', completed_at: at('2026-12-02'), money: { action: '退款', amount: 30 } },
      { action: '退货', order_no: 'A1', completed_at: at('2026-12-02'), money: { action: '退款', amount: 5 } },
      { action: '换货', order_no: 'A2', completed_at: at('2026-12-03') },
    ],
  });
  assert.equal(trend.granularity, 'day');
  assert.equal(trend.points.length, 3);
  const [d1, d2, d3] = trend.points;
  assert.equal(d1.revenue, 100);
  assert.equal(d2.revenue, 200);
  assert.equal(d2.refund_amount, 30);
  assert.equal(d2.net_revenue, 170);
  assert.equal(d2.retained_amount, 0);
  assert.equal(d3.retained_amount, 10);
  assert.equal(d1.unpaid_amount, 50);
  assert.equal(d2.pending_amount, 25);
  assert.equal(d1.orders, 1);
  assert.equal(d1.accessory_sales, 12);
  assert.equal(d3.accessory_sales, 40, '独立配品销售按收款日计入');
  assert.equal(d1.delivered_count, 1);
  assert.equal(d2.undelivered_count, 1);
  assert.equal(d2.returns_orders, 1, '同一单多条售后只算一单');
  assert.equal(d2.returns_items, 2);
  assert.equal(d2.returns_refund_amount, 35);
  assert.equal(d3.exchanges_orders, 1);
  assert.equal(d3.exchanges_items, 1);
  assert.deepEqual(d1.by_category.map((item) => item.name), ['鞋']);
  assert.equal(d1.by_category[0].delivered_count, 1);
  assert.equal(d2.by_type[0].undelivered_amount, 80);
  assert.equal(d1.by_category[0].undelivered_count, 0);
});
