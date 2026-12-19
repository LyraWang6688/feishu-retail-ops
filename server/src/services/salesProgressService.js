const {textValue} = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { readSaleLinkedRecord } = require('./salesRecordReader');
const { withSalesReadRetry } = require('./salesReadRetry');
const { SALES_CORRECTION } = require('../config/salesCorrection');
// ⭐ 2026-10-08：售后退货会在收款记录里出现 **已退款 / 已留存**，不认会抛「未知收款状态」。
// ⚠️ 2026-12-19 金额口径纠正：现行退货流程保留原「已收款」行，另新建退款/留存行
//    （afterSalesReturnService）；所以：
//      · 应收取销售主表「总金额」= 鞋类总额 + 配品总额（售后已更新，含配品）；
//      · 已退款 / 已留存 要冲减已收，不能再当已收款加（否则 158 + 79 = 237 被误判超收）；
//      · 已抵扣：普通新单算已结清；售后原单（afterSalesCount>0）里它是原已收款转留存
//        又用掉，同一笔不能再加（原已收款行还在）⇒ 售后原单冲减。
//    （没传 shoeTotal 的纯函数调用仍按 明细实收 + 配品总额 兜底。）
//
// ⭐ 2026-10-08 小修（线上工单 bug，业务负责人批准"小修一下"）：
//   售后会把**原「销售明细」行**的「履约状态」改成 `已退货 / 已换货 / 已赔货`
//   （见 config/afterSalesStatus）。这三种以前会 throw，导致订单列表 500：
//     2026-10-08 01:41（+8）error「未知销售明细履约状态：已换货」
//   ⇒ 履约这一维仍按「已结清」= 已交付算（别和钱那一维混）。
const { isAfterSalesFulfillment, AFTER_SALES_PAYMENT_STATUS } = require('../config/afterSalesStatus');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');

const cents = (value, label) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || Math.abs(number * 100 - Math.round(number * 100)) > 1e-6) {
    throw new Error(`${label}必须是非负的两位小数金额`);
  }
  return Math.round(number * 100);
};

const progressFromRecords = (details, receipts, detailFields, paymentFields, context = {}) => {
  // 2026-12-19：销售主表「配品总额」也是实收金额；只算销售明细会误报超收并跳过整单。
  const accessoryRaw = textValue(context.accessoryAmount).trim();
  const accessoryCents = accessoryRaw ? cents(accessoryRaw, SALES_CORRECTION.labels.accessoryAmount) : 0;
  // 鞋类总额（主表）：售后（退货/换货）会更新它；有值时 应收 = 鞋类总额 + 配品总额（= 公式总金额），
  // 不再从明细逐行拼（已退货/已换货的旧明细还在，会把已退的鞋又算成应收）。
  const shoeTotalRaw = textValue(context.shoeTotal).trim();
  const shoeTotalCents = shoeTotalRaw
    ? cents(shoeTotalRaw, V1_BITABLE_SCHEMA.tables.salesEntry.fields.totalAmount)
    : null;
  const afterSalesCount = Number(context.afterSalesCount) || 0;
  let amountCents = 0;
  let quantity = 0;
  let delivered = 0;
  let amountKnown = details.length > 0;
  for (const detail of details) {
    const rawAmount = textValue(detail.fields?.[detailFields.actualAmount]).trim();
    if (!rawAmount) amountKnown = false;
    else amountCents += cents(rawAmount, '销售明细实收金额');
    const rawStatus = textValue(detail.fields?.[detailFields.fulfillmentStatus]) || '未交付';
    // ⭐ 2026-10-08：售后件（退过 / 换过 / 赔过）在**履约这一维**按"**已结清**"算 ⇒ 归到既有的
    //   「已交付」档，**不再计待交付**（口径出处：本单据 = 业务负责人 2026-10-08 批准的"小修"，
    //   她的原话「那条工作台的 bug（订单列表整页失败）小修一下」；取值出处 = `config/afterSales`
    //   的 `AFTER_SALES_FULFILLMENT_EXCLUDED` / `isAfterSalesFulfillment`）。
    //   为什么归「已交付」而不是"整条跳过"：
    //     · 这两个计数器（`quantity` / `delivered`）只有 未交付 / 已交付 两档，
    //       `pendingDeliveryQuantity = quantity - delivered` 的口径是按这两档写的；
    //     · 归「已交付」⇒ 这一条对 `pendingDeliveryQuantity` 的贡献 **= 0**（与"跳过"完全相同，
    //       "待交付"的数字不动），同时不会把一张**全是售后件**的单算成 `quantity = 0`
    //       （那样它会显示成"未交付"，与事实相反）；
    //     · 履约这一维按"已结清"算 ⇒ 归到「已交付」档（钱那一维的应收/已收见文件头）。
    // ⚠️ 这**不兜底吞错**：预期之外的履约状态（例：'已撤单'）照旧在下一行**大声抛**。
    // ⭐ 2026-10-11（B/C）：**配品行**（`config/sellableKinds` 里 `requiresFulfillment: false`
    //    的配品）在写单时就是「已交付」⇒ 它对 `pendingDeliveryQuantity` 的贡献**恒为 0**，
    //    也就是"不参与待交付计算"（与交付那一步显式跳过它同一个口径）。
    //    ⚠️ 刻意**不**把它整个排除出 `quantity`：纯配品单若 quantity=0，会被算成"未交付"
    //    （`delivered === 0 ? '未交付'`），那与事实正好相反。
    const status = isAfterSalesFulfillment(rawStatus) ? '已交付' : rawStatus;
    if (!['未交付', '已交付'].includes(status)) throw new Error(`未知销售明细履约状态：${status}`);
    quantity += 1;
    if (status === '已交付') delivered += 1;
  }
  if (shoeTotalCents !== null) { amountCents = shoeTotalCents + accessoryCents; amountKnown = true; }
  else amountCents += accessoryCents;

  let paidCents = 0;
  let platformPendingCents = 0;
  for (const receipt of receipts) {
    const status = textValue(receipt.fields?.[paymentFields.status]) || '已收清';
    const value = cents(textValue(receipt.fields?.[paymentFields.amount]), '收款金额');
    if (status === '待平台结算') platformPendingCents += value;
    else if (status === '未收款') continue;
    // 已收款 / 已收清 / 已结清 = 钱到了。
    else if (status === '已收款' || status === '已收清' || status === '已结清') paidCents += value;
    // 2026-12-19：现行退货流程保留原「已收款」行，再新建「已退款 / 已留存」行 ⇒ 要冲减已收。
    else if (status === AFTER_SALES_PAYMENT_STATUS.REFUNDED || status === AFTER_SALES_PAYMENT_STATUS.RETAINED) {
      paidCents -= value;
    }
    // 已抵扣：新单是拿客户留存款付款（算已结清）；售后原单里它是原已收款转留存又用掉，
    // 同一笔不能再加一次（原已收款行还在）⇒ 售后原单按冲减。不是新现金，不计营业额。
    else if (status === AFTER_SALES_PAYMENT_STATUS.DEDUCTED) {
      paidCents += afterSalesCount > 0 ? -value : value;
    }
    else throw new Error(`未知收款状态：${status}`);
  }
  if (amountKnown && paidCents + platformPendingCents > amountCents) {
    throw new Error('累计收款及待平台结算金额超过实收金额，请核对销售明细或收款记录');
  }
  const fulfillmentStatus = delivered === 0 ? '未交付' : delivered === quantity ? '已交付' : '部分交付';
  const customerPendingCents = amountCents - paidCents - platformPendingCents;
  const paymentStatus = !amountKnown ? '' : paidCents === amountCents ? '已收款' :
    customerPendingCents === 0 && platformPendingCents > 0 ? '待平台结算' :
    paidCents === 0 && platformPendingCents === 0 ? '未收款' : '部分收款';
  return {
    receivableAmount: amountKnown ? amountCents / 100 : null,
    paidAmount: paidCents / 100,
    pendingAmount: amountKnown ? customerPendingCents / 100 : null,
    platformPendingAmount: platformPendingCents / 100,
    quantity,
    deliveredQuantity: delivered,
    pendingDeliveryQuantity: quantity - delivered,
    fulfillmentStatus,
    paymentStatus,
    orderStatus: amountKnown && paidCents === amountCents && delivered === quantity ? '已完成' : '已确认',
  };
};

class SalesProgressService {
  constructor({ gateway, retryDelays } = {}) {
    if (!gateway) throw new Error('SalesProgressService requires gateway');
    this.gateway = gateway;
    this.retryDelays = retryDelays;
  }

  async forOrder(salesEntryRecordId, expected = {}) {
    return withSalesReadRetry(() => this._forOrder(salesEntryRecordId, expected), 'sales_progress',
      { delays: this.retryDelays });
  }

  async _forOrder(salesEntryRecordId, expected = {}) {
    const [allDetails, allReceipts, salesEntry] = await Promise.all([
      this.gateway.listAll('salesDetail'), this.gateway.listAll('paymentRecord'),
      this.gateway.get('salesEntry', salesEntryRecordId),
    ]);
    const detailFields = this.gateway.table('salesDetail').fields;
    const paymentFields = this.gateway.table('paymentRecord').fields;
    const detailsById = new Map(allDetails.filter((record) =>
      strictLinkedRecordIds(record.fields?.[detailFields.salesEntry]).includes(salesEntryRecordId))
      .map((record) => [record.record_id, record]));
    const receiptsById = new Map(allReceipts.filter((record) =>
      strictLinkedRecordIds(record.fields?.[paymentFields.salesEntry]).includes(salesEntryRecordId))
      .map((record) => [record.record_id, record]));
    // Bitable's list endpoint can lag behind a successful create. Read the
    // record IDs returned by that create directly before deriving statuses.
    for (const id of expected.detailRecordIds || []) {
      const record = await readSaleLinkedRecord(this.gateway, 'salesDetail', id,
        detailFields.salesEntry, salesEntryRecordId);
      detailsById.set(id, record);
    }
    for (const id of expected.paymentRecordIds || []) {
      const record = await readSaleLinkedRecord(this.gateway, 'paymentRecord', id,
        paymentFields.salesEntry, salesEntryRecordId);
      receiptsById.set(id, record);
    }
    const details = [...detailsById.values()];
    const receipts = [...receiptsById.values()];
    const entryFields = this.gateway.table('salesEntry').fields;
    return progressFromRecords(details, receipts, detailFields, paymentFields, {
      accessoryAmount: salesEntry?.fields?.[entryFields.accessoryAmount],
      shoeTotal: salesEntry?.fields?.[entryFields.totalAmount],
      afterSalesCount: salesEntry?.fields?.[entryFields.afterSalesCount],
    });
  }

  async sync(salesEntryRecordId, expected = {}) {
    const progress = await this.forOrder(salesEntryRecordId, expected);
    // The master fulfillment/payment cells are Bitable formulas. Their owners
    // are sales details and payment records, never this service.
    //
    // 🔴 2026-10-06：本方法**不写任何状态列**（只算、只返回 —— 见下面的 return）。
    //    ⚠️ 曾经的「订单状态」映射已被删除（业务负责人 2026-10-06 晚把那一列整列删掉），
    //       所以这里**没有、也不能有**写它的代码。
    //    业务负责人把四个状态维度落到实处，销售那一维的新家是「销售状态」
    //    （由 salesOrderService / afterSalesService 经 SalesStatusWriter 写，
    //     见 config/salesStatusDimensions）。
    //    ⚠️ `progress.orderStatus` 这个**返回值里的 JS 字段**保留：secondDeliveryService
    //       用它判"已完成"（`:287`）、网页工作台也读它 —— 它只是算出来的进度，不是表字段。
    return progress;
  }
}

module.exports = { SalesProgressService, progressFromRecords, cents };
