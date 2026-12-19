const test = require('node:test');
const assert = require('node:assert/strict');
const { progressFromRecords } = require('../src/services/salesProgressService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const detailFields = { actualAmount: '实收金额', fulfillmentStatus: '履约状态' };
const paymentFields = { amount: '交易金额', status: '钱款状态' };
const shoe = (amount, delivered = false) => ({ fields: {
  实收金额: amount, 履约状态: delivered ? '已交付' : '未交付',
} });
const receipt = (amount, status) => ({ fields: { 交易金额: amount, 钱款状态: status } });

test('platform voucher is not cash received or a customer balance', () => {
  const result = progressFromRecords([shoe(254.4, true)],
    [receipt(169, '已收清'), receipt(85.4, '待平台结算')], detailFields, paymentFields);
  assert.equal(result.paidAmount, 169);
  assert.equal(result.platformPendingAmount, 85.4);
  assert.equal(result.pendingAmount, 0);
  assert.equal(result.paymentStatus, '待平台结算');
  assert.equal(result.orderStatus, '已确认');
  const settled = progressFromRecords([shoe(254.4, true)],
    [receipt(169, '已收清'), receipt(85.4, '已收清')], detailFields, paymentFields);
  assert.equal(settled.paidAmount, 254.4);
  assert.equal(settled.paymentStatus, '已收款');
});

test('cash sale is fully paid and delivered only when both facts exist', () => {
  const result = progressFromRecords([shoe(220, true)], [receipt(220)], detailFields, paymentFields);
  assert.equal(result.paymentStatus, '已收款');
  assert.equal(result.fulfillmentStatus, '已交付');
  assert.equal(result.orderStatus, '已完成');
  assert.equal(result.pendingAmount, 0);
});

test('deposit creates pending collection and pending delivery without placeholder receipt', () => {
  const result = progressFromRecords([shoe(180)],
    [receipt(50, '已收款'), receipt(130, '未收款')], detailFields, paymentFields);
  assert.equal(result.pendingAmount, 130);
  assert.equal(result.paymentStatus, '部分收款');
  assert.equal(result.pendingDeliveryQuantity, 1);
  assert.equal(result.fulfillmentStatus, '未交付');
});

test('delivered unpaid order remains in collection queue', () => {
  const result = progressFromRecords([shoe(260, true)], [], detailFields, paymentFields);
  assert.equal(result.pendingAmount, 260);
  assert.equal(result.paymentStatus, '未收款');
  assert.equal(result.fulfillmentStatus, '已交付');
});

test('multiple shoes and mixed receipts stay on one order', () => {
  const result = progressFromRecords([shoe(89, true), shoe(59), shoe(39, true)],
    [receipt(100), receipt(87)], detailFields, paymentFields);
  assert.equal(result.receivableAmount, 187);
  assert.equal(result.paidAmount, 187);
  assert.equal(result.pendingDeliveryQuantity, 1);
  assert.equal(result.fulfillmentStatus, '部分交付');
});

test('an old detail with no actual amount is not shown as zero-amount debt', () => {
  const result = progressFromRecords([shoe('')], [], detailFields, paymentFields);
  assert.equal(result.receivableAmount, null);
  assert.equal(result.pendingAmount, null);
  assert.equal(result.paymentStatus, '');
});

// ⭐ 2026-10-08 售后退货口径：退货"改原收款状态"会把**原单**的收款行改成 已退款 / 已留存
//（业务负责人逐字：「把收款改成"已退款"……用户留存，那就是已留存」）。
// 这两个取值必须被进度口径**认出来**，否则原单的每一次进度计算都会抛「未知收款状态」。
test('⭐ 退货：应收取主表鞋类总额，已退款 / 已留存冲减已收（原已收款行仍保留）', () => {
  const returned = (amount) => ({ fields: { 实收金额: amount, 履约状态: '已退货' } });
  for (const status of ['已退款', '已留存']) {
    const result = progressFromRecords([shoe(79, true), returned(79)],
      [receipt(158, '已收款'), receipt(79, status)], detailFields, paymentFields,
      { shoeTotal: 79, accessoryAmount: 0, afterSalesCount: 1 });
    assert.equal(result.receivableAmount, 79, `${status}：应收只看主表 79，不算已退货那行的 79`);
    assert.equal(result.paidAmount, 79, `${status}：158 − 79 = 净收 79`);
    assert.equal(result.pendingAmount, 0);
    assert.equal(result.paymentStatus, '已收款');
  }
  const allReturned = progressFromRecords([returned(200)],
    [receipt(200, '已收款'), receipt(200, '已退款')], detailFields, paymentFields,
    { shoeTotal: 0, afterSalesCount: 1 });
  assert.equal(allReturned.receivableAmount, 0);
  assert.equal(allReturned.paidAmount, 0);
  assert.equal(allReturned.pendingAmount, 0);
  assert.equal(allReturned.paymentStatus, '已收款');
  assert.throws(() => progressFromRecords([shoe(250, true)], [receipt(250, '红包')], detailFields, paymentFields),
    /未知收款状态：红包/);
});

test('⭐ 混合 已换货+已退货+已交付：应收以主表鞋类总额 59 为准，不从明细拼 177', () => {
  const inStatus = (amount, status) => ({ fields: { 实收金额: amount, 履约状态: status } });
  const result = progressFromRecords([inStatus(59, '已换货'), inStatus(59, '已退货'), inStatus(59, '已交付')],
    [receipt(118, '已收款'), receipt(59, '已退款')], detailFields, paymentFields,
    { shoeTotal: 59, afterSalesCount: 1 });
  assert.equal(result.receivableAmount, 59);
  assert.equal(result.paidAmount, 59, '118 − 59 = 59');
  assert.equal(result.pendingAmount, 0);
  assert.equal(result.paymentStatus, '已收款');
});

test('⭐ 已抵扣：新单算已收；售后原单里它是原已收款转留存又用掉，要冲减（否则仍会超收）', () => {
  const fresh = progressFromRecords([shoe(79, true)], [receipt(79, '已抵扣')], detailFields, paymentFields,
    { shoeTotal: 79, afterSalesCount: 0 });
  assert.equal(fresh.paidAmount, 79);
  assert.equal(fresh.pendingAmount, 0);
  const originalAfterReturn = progressFromRecords([shoe(79, false)],
    [receipt(79, '已收款'), receipt(79, '已抵扣')], detailFields, paymentFields,
    { shoeTotal: 0, afterSalesCount: 1 });
  assert.equal(originalAfterReturn.receivableAmount, 0);
  assert.equal(originalAfterReturn.paidAmount, 0, '79 已收款 − 79 已抵扣 = 0');
  assert.equal(originalAfterReturn.pendingAmount, 0);
});

// ⭐ 2026-10-08 小修（线上工单 bug，业务负责人批准的"小修"）：
//   售后会把**原销售明细行**的「履约状态」改成 已退货 / 已换货 / 已赔货
//   （判据 = config/afterSales.isAfterSalesFulfillment；取值见 AFTER_SALES_FULFILLMENT）。
//   这三种取值以前会抛「未知销售明细履约状态」⇒ **一条明细把整页工作台订单列表打成 500**：
//     2026-10-08 01:41（+8）event=workbench.sales.orders.failed
//     request_id=fe605d92-b824-4e4f-b86c-ab3c44502829 error="未知销售明细履约状态：已换货"
//   口径（唯一的判据来源是 config/afterSales，别新造一份中文）：
//     **这条明细在履约这一维"已结清" ⇒ 不再计待交付**，归到既有的「已交付」档。
test('⭐ 售后的「已退货 / 已换货 / 已赔货」不再是"未知销售明细履约状态"（按这一维已结清算）', () => {
  const inStatus = (amount, status) => ({ fields: { 实收金额: amount, 履约状态: status } });
  for (const status of ['已退货', '已换货', '已赔货']) {
    // 同一张单：一条已交付 + 一条售后件。与"那一条写已交付"逐字段对照 ——
    // 这就是"归到既有档位、不改待交付/待收算法"的证据。
    const afterSales = progressFromRecords([shoe(250, true), inStatus(120, status)],
      [receipt(250)], detailFields, paymentFields);
    const sameAsDelivered = progressFromRecords([shoe(250, true), shoe(120, true)],
      [receipt(250)], detailFields, paymentFields);
    assert.deepEqual(afterSales, sameAsDelivered, `${status}：口径必须与"这一条=已交付"完全一致`);
    assert.equal(afterSales.pendingDeliveryQuantity, 0, `${status}：不再计待交付`);
    assert.equal(afterSales.fulfillmentStatus, '已交付', `${status}：这一维按已结清算`);
    assert.equal(afterSales.receivableAmount, 370, `${status}：待收口径不变（金额照记）`);
  }
  // 一张**全是**售后件的单：不许算成"没有明细 ⇒ 未交付"（那与事实相反）。
  const onlyAfterSales = progressFromRecords([inStatus(0, '已赔货')], [], detailFields, paymentFields);
  assert.equal(onlyAfterSales.quantity, 1);
  assert.equal(onlyAfterSales.pendingDeliveryQuantity, 0);
  assert.equal(onlyAfterSales.fulfillmentStatus, '已交付');
  // ⚠️ 但**预期之外**的履约状态仍然要**大声抛**（不许把"兜底"做进计算器）。
  assert.throws(() => progressFromRecords([shoe(250, true), inStatus(120, '已撤单')], [], detailFields, paymentFields),
    /未知销售明细履约状态：已撤单/);
});

test('配品金额也属于实收金额：明细89 + 配品1 = 90，收款90不超收', () => {
  const result = progressFromRecords([shoe(89, true)], [receipt(90, '已收款')], detailFields, paymentFields, { accessoryAmount: 1 });
  assert.equal(result.receivableAmount, 90);
  assert.equal(result.paidAmount, 90);
  assert.equal(result.pendingAmount, 0);
  assert.equal(result.paymentStatus, '已收款');
});

test('加上配品后仍拒绝真正超收：明细89 + 配品1，收款91要抛错', () => {
  assert.throws(() => progressFromRecords([shoe(89, true)], [receipt(91, '已收款')], detailFields, paymentFields, { accessoryAmount: 1 }),
    /累计收款及待平台结算金额超过实收金额/);
});

test('SalesProgressService.forOrder 也把主表配品总额计入实收（89+1=90，收款90），不再误判超收', async () => {
  const tables = V1_BITABLE_SCHEMA.tables;
  const gateway = {
    table: (key) => tables[key],
    listAll: async (key) => ({
      salesDetail: [{ record_id: 'detail_0012', fields: { 销售单号: [{ record_ids: ['order_0012'] }], 实收金额: 89, 履约状态: '已交付' } }],
      paymentRecord: [{ record_id: 'receipt_0012', fields: { 关联销售单: [{ record_ids: ['order_0012'] }], 交易金额: 90, 钱款状态: '已收款' } }],
    }[key] || []),
    get: async (key, id) => { assert.equal(key, 'salesEntry'); return { record_id: id, fields: { 配品总额: 1 } }; },
  };
  const { SalesProgressService } = require('../src/services/salesProgressService');
  const result = await new SalesProgressService({ gateway }).forOrder('order_0012');
  assert.equal(result.receivableAmount, 90);
  assert.equal(result.paidAmount, 90);
  assert.equal(result.pendingAmount, 0);
  assert.equal(result.paymentStatus, '已收款');
});

test('⭐「已抵扣」按已结清算（留存被消费），不再是未知收款状态；营业额仍不能把它当现金', () => {
  const result = progressFromRecords([shoe(79, true)], [receipt(79, '已抵扣')], detailFields, paymentFields);
  assert.equal(result.paidAmount, 79);
  assert.equal(result.pendingAmount, 0);
  assert.equal(result.paymentStatus, '已收款');
  const { SALES_QUERY } = require('../src/config/salesQuery');
  assert.equal(SALES_QUERY.paymentStatuses.includes('已抵扣'), false, '已抵扣不是现金收入，不计营业额');
});
