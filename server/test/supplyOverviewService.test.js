'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSupplyOverviewService } = require('../src/services/supplyOverviewService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const F = (table, key) => V1_BITABLE_SCHEMA.tables[table].fields[key];
const link = (id) => [{ record_ids: [id], table_id: 'tbl_test', type: 1 }];
const name = (table, key, value) => ({ [F(table, key)]: value });

const fixture = () => {
  const rows = {
    behavior: [
      { record_id: 'b_pin', fields: { 行为编码: 'STOCK_PURCHASE_INCREASE', 行为名称: '采购增加' } },
      { record_id: 'b_pout', fields: { 行为编码: 'STOCK_PURCHASE_DECREASE', 行为名称: '采购减少' } },
      { record_id: 'b_sout', fields: { 行为编码: 'STOCK_SALE_DECREASE', 行为名称: '销售减少' } },
      { record_id: 'b_sret', fields: { 行为编码: 'STOCK_SALE_INCREASE', 行为名称: '销售增加' } },
      { record_id: 'b_manual', fields: { 行为编码: 'STOCK_MANUAL_INCREASE', 行为名称: '手工调增' } },
      { record_id: 'bh_in', fields: { 行为编码: 'PURCHASE_IN', 行为名称: '入库' } },
      { record_id: 'bh_ret', fields: { 行为编码: 'PURCHASE_RETURN', 行为名称: '退货' } },
    ],
    supplier: [
      { record_id: 'sup_a', fields: { 供应商名称: '七匹狼/吉祥鸟' } },
      { record_id: 'sup_b', fields: { 供应商名称: '三星' } },
    ],
    product: [
      { record_id: 'p1', fields: { 供应商: link('sup_a') } },
      { record_id: 'p2', fields: { 供应商: link('sup_b') } },
    ],
    purchaseOrderBatch: [
      {
        record_id: 'batch_in',
        fields: {
          报货批次号: 'CGD-IN',
          发生行为: link('bh_in'),
          供应商: '七匹狼/吉祥鸟',
          出入库日: '2026-11-10T10:00:00+08:00', // 2026-12-07 业务负责人改名：到货日 → 出入库日
          货单金额: 1000,
          到货数量: 10,
          报货数量: 10,
        },
      },
      {
        record_id: 'batch_ret',
        fields: {
          报货批次号: 'CGD-RET',
          发生行为: link('bh_ret'),
          供应商: '',
          报货日: '2026-12-02T10:00:00+08:00',
          货单金额: 100,
          报货数量: 2,
        },
      },
    ],
    paymentTransaction: [
      {
        record_id: 'tx_ret',
        fields: {
          报货批次号: link('batch_ret'),
          供应商合并: '七匹狼/吉祥鸟',
          发生行为: '退货',
          货单金额: 100,
          交易日: '2026-12-02T10:00:00+08:00',
        },
      },
    ],
    salesDetail: [
      {
        record_id: 's1',
        fields: {
          recordID: 'p1', 销售单号: link('E1'), 编号: link('p1'), 尺码: link('size1'),
          交付日: '2026-11-15T10:00:00+08:00', 实收金额: 300, 履约状态: ['已交付'],
        },
      },
      {
        record_id: 's2',
        fields: {
          recordID: 'p2', 销售单号: link('E2'), 编号: link('p2'), 尺码: link('size2'),
          交付日: '2026-12-01T10:00:00+08:00', 实收金额: 500, 履约状态: ['已交付'],
        },
      },
      {
        record_id: 's3',
        fields: {
          recordID: 'p1', 销售单号: link('E1'), 编号: link('p1'), 尺码: link('size1'),
          交付日: '2026-11-20T10:00:00+08:00', 实收金额: 200, 履约状态: ['已退货'],
        },
      },
    ],
    inventoryLedger: [
      { record_id: 'l1', fields: { 库存行为: link('b_pin'), 变动数量: 10, 创建时间: '2026-11-10T10:00:00+08:00', 关联采购: link('batch_in'), 编号: link('p1') } },
      { record_id: 'l2', fields: { 库存行为: link('b_pout'), 变动数量: 2, 创建时间: '2026-12-02T10:00:00+08:00', 关联采购: link('batch_ret'), 编号: link('p1') } },
      { record_id: 'l3', fields: { 库存行为: link('b_sout'), 变动数量: 1, 创建时间: '2026-11-15T10:00:00+08:00', 关联销售: link('E1'), 编号: link('p1') } },
      { record_id: 'l4', fields: { 库存行为: link('b_sout'), 变动数量: 1, 创建时间: '2026-11-20T10:00:00+08:00', 关联销售: link('E1'), 编号: link('p1') } },
      { record_id: 'l5', fields: { 库存行为: link('b_sout'), 变动数量: 1, 创建时间: '2026-12-01T10:00:00+08:00', 关联销售: link('E2'), 编号: link('p2') } },
      { record_id: 'l6', fields: { 库存行为: link('b_sret'), 变动数量: 1, 创建时间: '2026-12-03T10:00:00+08:00', 关联销售: link('E1'), 编号: link('p1'), 尺码: link('size1') } },
      { record_id: 'l7', fields: { 库存行为: link('b_manual'), 变动数量: 5, 创建时间: '2026-11-12T10:00:00+08:00', 编号: link('p1') } },
    ],
    paymentRecord: [
      { record_id: 'r1', fields: { 收支方向: ['退回'], 交易金额: 150, 收付日: '2026-12-04T10:00:00+08:00' } },
    ],
  };
  return {
    table: () => null,
    listAll: async (tableKey) => rows[tableKey] || [],
  };
};

const serviceOf = (gateway) => createSupplyOverviewService({
  gateway,
  now: () => new Date('2026-12-05T10:00:00+08:00'),
  pageReadPolicy: { read: async (_label, work) => work() },
  loadConfig: (_tableKey, _fields, loader) => loader(),
});

test('AC-SO1 月度四指标：总/净采购、总/净销售，退货按退货月', async () => {
  const result = await serviceOf(fixture()).getOverview({
    granularity: 'month', from: '2026-11-01', to: '2026-12-31',
  });
  assert.equal(result.buckets.length, 2);
  const [nov, dec] = result.buckets;
  assert.equal(nov.key, '2026-11');
  assert.equal(dec.key, '2026-12');
  // 11 月：采购 1000/10；销售毛 500/2（300 交付 + 200 后来退货的原单）
  assert.deepEqual(nov.purchase.gross, { amount: 1000, qty: 10 });
  assert.deepEqual(nov.purchase.net, { amount: 1000, qty: 10 });
  assert.deepEqual(nov.sales.gross, { amount: 500, qty: 2 });
  assert.deepEqual(nov.sales.net, { amount: 500, qty: 2 });
  // 12 月：采购退货 100/2；销售毛 500/1；销售退货 200/1
  assert.deepEqual(dec.purchase.return, { amount: 100, qty: 2 });
  assert.deepEqual(dec.purchase.net, { amount: -100, qty: -2 });
  assert.deepEqual(dec.sales.gross, { amount: 500, qty: 1 });
  assert.deepEqual(dec.sales.return, { amount: 200, qty: 1 });
  assert.deepEqual(dec.sales.net, { amount: 300, qty: 0 });
  // 合计
  assert.deepEqual(result.totals.purchase, {
    gross: { amount: 1000, qty: 10 }, return: { amount: 100, qty: 2 }, net: { amount: 900, qty: 8 },
  });
  assert.deepEqual(result.totals.sales, {
    gross: { amount: 1000, qty: 3 }, return: { amount: 200, qty: 1 }, net: { amount: 800, qty: 2 },
  });
  assert.equal(result.refunds.amount, 150);
});

test('AC-SO2 供应商拆解：采购/销售分开归，未分类桶保留', async () => {
  const result = await serviceOf(fixture()).getOverview({
    granularity: 'month', from: '2026-11-01', to: '2026-12-31',
  });
  const byName = new Map(result.suppliers.map((row) => [row.name, row]));
  const qpl = byName.get('七匹狼/吉祥鸟');
  assert.equal(qpl.purchase.net.amount, 900);
  assert.equal(qpl.purchase.net.qty, 8);
  assert.equal(qpl.sales.gross.amount, 500);
  assert.equal(qpl.sales.return.amount, 200);
  assert.equal(qpl.sales.net.amount, 300);
  const samsung = byName.get('三星');
  assert.equal(samsung.purchase.gross.amount, 0);
  assert.equal(samsung.sales.net.amount, 500);
  assert.equal(result.missing.unmatched_sales_returns, 0);
  assert.equal(result.reconciliation.ok, true);
});

test('AC-SO3 日/周/季/年桶键与当前桶标记', async () => {
  const service = serviceOf(fixture());
  const day = await service.getOverview({ granularity: 'day', from: '2026-12-01', to: '2026-12-04' });
  assert.deepEqual(day.buckets.map((b) => b.key), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  assert.equal(day.buckets.at(-1).partial, false);
  const week = await service.getOverview({ granularity: 'week', from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(week.buckets.map((b) => b.key), ['2026-W49']);
  const quarter = await service.getOverview({ granularity: 'quarter', from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(quarter.buckets.map((b) => b.key), ['2026-Q4']);
  const year = await service.getOverview({ granularity: 'year', from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(year.buckets.map((b) => b.key), ['2026']);
});

test('AC-SO4 手工调整不算采购/销售', async () => {
  const result = await serviceOf(fixture()).getOverview({
    granularity: 'month', from: '2026-11-01', to: '2026-11-30',
  });
  assert.equal(result.buckets[0].purchase.gross.qty, 10, '手工调增 5 不计入');
  assert.equal(result.buckets[0].sales.gross.qty, 2);
});

test('AC-SO5 区间不合法 / 粒度不合法 ⇒ 400', async () => {
  const service = serviceOf(fixture());
  await assert.rejects(
    () => service.getOverview({ granularity: 'month', from: '2026-12-31', to: '2026-12-01' }),
    (error) => error.statusCode === 400,
  );
  await assert.rejects(
    () => service.getOverview({ granularity: 'fortnight', from: '2026-12-01', to: '2026-12-02' }),
    (error) => error.statusCode === 400,
  );
});
