'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAfterSalesLedgerReadService } = require('../src/services/afterSalesLedgerReadService');

const fields = {
  requestId: '请求ID', afterSalesType: '售后类型', completedAt: '售后完成日',
  salesEntry: '原销售主表', originalDetail: '原销售明细', moneyAction: '资金处理',
  moneyRecord: 'S交易明细', newDetail: '换货新明细', diffAmount: '差价金额',
  afterSalesBy: '售后人', dataSource: '数据来源', remark: '备注',
};
const readOnlyFields = {
  originalSoldAt: { name: '原成交日' },
  originalAmount: { name: '原成交金额' },
  originalItemNo: { name: '原货号' },
  originalColor: { name: '原颜色' },
  originalSize: { name: '原尺码' },
  moneyAmount: { name: 'S金额' },
  moneyMethod: { name: 'S方式' },
  moneyReceivedAt: { name: 'S收付日' },
  newItemNo: { name: '新货号' },
  newColor: { name: '新颜色' },
  newSize: { name: '新尺码' },
  newAmount: { name: '新成交金额' },
};

const makeGateway = (rows) => {
  const calls = [];
  return {
    calls,
    table: (key) => (key === 'afterSalesLedger'
      ? { tableName: '售后流水', tableId: 'tbl_test_ledger', fields, readOnlyFields }
      : null),
    listByFilter: async (key, filter, options) => {
      calls.push({ key, filter, options });
      return rows;
    },
  };
};

test('按售后完成日过滤，映射原鞋 / 退款 / 换货新鞋', async () => {
  const rows = [
    {
      record_id: 'ledger_return',
      fields: {
        售后类型: [{ text: '退货' }],
        售后完成日: Date.UTC(2026, 11, 4, 2, 0),
        原销售主表: [{ text: 'XSD-20261201-0008' }],
        资金处理: '退款',
        S交易明细: [{ text: 'XSD-20261201-0008-退款-02' }],
        原成交日: [Date.UTC(2026, 11, 1, 2, 0)],
        原成交金额: [200],
        原货号: [{ text: '3002' }],
        原颜色: [{ text: '黑色' }],
        原尺码: [{ text: '38' }],
        S金额: [200],
        S方式: [{ text: '微信扫码' }],
        S收付日: [Date.UTC(2026, 11, 4, 2, 5)],
        售后人: [{ name: '赵瑞玲' }],
        数据来源: '补录',
        备注: '',
      },
    },
  ];
  const gateway = makeGateway(rows);
  const service = createAfterSalesLedgerReadService({ gateway });
  const out = await service.listByCompletedAt({ from: '2026-12-04', to: '2026-12-04', today: '2026-12-04' });
  assert.equal(gateway.calls.length, 1);
  assert.equal(gateway.calls[0].key, 'afterSalesLedger');
  assert.match(gateway.calls[0].filter, /售后完成日/);
  assert.ok(gateway.calls[0].options.fieldNames.includes('售后完成日'));
  assert.equal(out[0].action, '退货');
  assert.equal(out[0].order_no, 'XSD-20261201-0008');
  assert.deepEqual(out[0].original, {
    sold_at: Date.UTC(2026, 11, 1, 2, 0), amount: 200, item_no: '3002', color: '黑色', size: '38',
  });
  assert.deepEqual(out[0].money, {
    action: '退款', amount: 200, method: '微信扫码', received_at: Date.UTC(2026, 11, 4, 2, 5),
  });
  assert.equal(out[0].exchange, null);
  assert.equal(out[0].operator, '赵瑞玲');
});

test('换货：新鞋字段和差价映射；无差价金额为空', async () => {
  const rows = [{
    record_id: 'ledger_exchange',
    fields: {
      售后类型: [{ text: '换货' }],
      售后完成日: Date.UTC(2026, 11, 4, 3, 0),
      原销售主表: [{ text: 'XSD-20261130-0002' }],
      资金处理: '无差价',
      换货新明细: [{ text: 'XSD-20261130-0002-02' }],
      差价金额: '0',
      原成交日: [Date.UTC(2026, 10, 30, 2, 0)],
      原成交金额: [99],
      原货号: [{ text: '29332' }],
      原颜色: [{ text: '黑色' }],
      原尺码: [{ text: '40' }],
      新货号: [{ text: '86822' }],
      新颜色: [{ text: '黑色' }],
      新尺码: [{ text: '39' }],
      新成交金额: [99],
      售后人: [{ name: '王颖' }],
      数据来源: '补录',
    },
  }];
  const service = createAfterSalesLedgerReadService({ gateway: makeGateway(rows) });
  const out = await service.listByCompletedAt({ from: '2026-12-04', to: '2026-12-04', today: '2026-12-04' });
  assert.equal(out[0].exchange.item_no, '86822');
  assert.equal(out[0].exchange.size, '39');
  assert.equal(out[0].exchange.amount, 99);
  assert.equal(out[0].money.action, '无差价');
  assert.equal(out[0].money.amount, null);
});

test('日期不合法 ⇒ 不读表，返回空数组', async () => {
  const gateway = makeGateway([]);
  const service = createAfterSalesLedgerReadService({ gateway });
  const out = await service.listByCompletedAt({ from: 'bad', to: '2026-12-04', today: '2026-12-04' });
  assert.deepEqual(out, []);
  assert.equal(gateway.calls.length, 0);
});