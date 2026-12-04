'use strict';

/**
 * S交易明细 → 客户资金往来 单向同步（2026-12-03）。
 *
 * 定位：
 *   · S交易明细是钱的唯一事实源；
 *   · 客户资金往来只做客户维度汇总，客户姓名 / 联系方式由页面补录；
 *   · 同步只写金额、状态、销售单、S交易明细、购买内容等派生字段，
 *     绝不覆盖客户姓名 / 联系方式，也绝不回写 S交易明细。
 *
 * 规则（业务负责人 2026-12-03 确认）：
 *   · 未收款 / 已留存：创建或更新为未结清；金额 0 跳过；
 *   · 已收款 / 已退款：只结算已有行（未结金额 0、已结清），不新建；
 *   · 待平台结算：暂不进入客户往来；
 *   · S交易明细删除：保留客户往来历史，不物理删除。
 *
 * 幂等键：交易明细ID（S交易明细.交易明细ID）。期初余额（INIT:）不参与同步。
 */
const { CUSTOMER_FUNDS_TABLE } = require('../config/customerFunds');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { textValue } = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { relation } = require('./v1ReferenceResolver');
const { logInfo } = require('../utils/logger');

const textOf = (value) => textValue(value).trim();
const numberOrZero = (value) => {
  const number = Number(textValue(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : 0;
};
const dateValue = (value) => {
  const raw = textValue(value).trim();
  if (!raw) return '';
  const number = Number(raw);
  if (Number.isFinite(number)) return number > 0 ? number : '';
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : '';
};

const createCustomerFundsSyncService = ({ gateway } = {}) => {
  if (!gateway) throw new Error('CustomerFundsSyncService requires gateway');
  const fundsTable = CUSTOMER_FUNDS_TABLE;
  const f = fundsTable.fields;
  const syncConfig = fundsTable.sync;
  const payment = V1_BITABLE_SCHEMA.tables.paymentRecord;
  const detail = V1_BITABLE_SCHEMA.tables.salesDetail;
  const product = V1_BITABLE_SCHEMA.tables.product;

  let queue = Promise.resolve();
  const runExclusive = (work) => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  const readPayments = async () => (await gateway.listAll('paymentRecord') || []);
  const readFunds = async () => (await gateway.listAll('customerFunds') || []);

  const mapsOf = (funds) => {
    const byTransactionId = new Map();
    const byPaymentRecordId = new Map();
    for (const record of funds) {
      const fields = record.fields || {};
      const transactionId = textOf(fields[f.transactionId]);
      const paymentIds = strictLinkedRecordIds(fields[f.sTransaction]);
      // 期初余额是手工初始化数据，不参与 S交易明细同步，也不能被同名键命中。
      if (transactionId.startsWith(syncConfig.initPrefix)) continue;
      if (transactionId && !byTransactionId.has(transactionId)) byTransactionId.set(transactionId, record);
      for (const id of paymentIds) if (!byPaymentRecordId.has(id)) byPaymentRecordId.set(id, record);
    }
    return { byTransactionId, byPaymentRecordId };
  };

  const existingOf = (paymentRecord, transactionId, maps) => (
    maps.byTransactionId.get(transactionId) || maps.byPaymentRecordId.get(paymentRecord.record_id) || null
  );

  /**
   * 购买内容 = 关联销售单下所有销售明细的「货品编号|尺码」，多行用换行分隔。
   * 货品编号本身已包含 颜色/类别（如 5689-8|黑色|女）。
   */
  const readPurchaseContent = async (entryIds) => {
    const wanted = new Set(entryIds.filter(Boolean));
    const result = new Map();
    if (!wanted.size) return result;
    const details = await gateway.listAll('salesDetail') || [];
    const products = await gateway.listAll('product') || [];
    const productMap = new Map((products || []).map((record) => [record.record_id, record]));
    for (const record of details) {
      const fields = record.fields || {};
      const detailEntryIds = strictLinkedRecordIds(fields[detail.fields.salesEntry]);
      const entryId = detailEntryIds.find((id) => wanted.has(id));
      if (!entryId) continue;
      const productIds = strictLinkedRecordIds(fields[detail.fields.product]);
      const productId = productIds[0] || '';
      const productFields = (productMap.get(productId) || {}).fields || {};
      const number = textOf(productFields[product.fields.number]);
      const size = textOf(fields[detail.fields.size]);
      const item = [number, size].filter(Boolean).join('|');
      if (!item) continue;
      if (!result.has(entryId)) result.set(entryId, []);
      result.get(entryId).push(item);
    }
    return new Map([...result.entries()].map(([key, items]) => [key, items.join('\n')]));
  };

  const patchOf = (paymentRecord, status, purchaseContent) => {
    const fields = paymentRecord.fields || {};
    const amount = numberOrZero(fields[payment.fields.amount]);
    const transactionId = textOf(fields[payment.fields.receiptId]);
    const entryIds = strictLinkedRecordIds(fields[payment.fields.salesEntry]);
    // 交易日 = 交易创建时间（飞书自动时间列，只读）；结清日期才是收付日。
    //   2026-12-04 业务负责人指出：之前两个日期都取收付日，导致已结清行两列完全相同。
    //   走 readOnlyFields.createdTime，避免被自动时间列「可写」哨兵误判。
    const occurredAt = dateValue(fields[payment.readOnlyFields.createdTime.name]);
    const open = syncConfig.openStatuses.includes(status);
    const settled = syncConfig.settledStatuses.includes(status);
    if (!open && !settled) return null;
    if (open && amount <= 0) return { skip: 'zero_amount' };
    if (!transactionId) return { skip: 'transaction_id_missing' };
    const patch = {
      transactionId,
      sTransaction: relation(paymentRecord.record_id),
      source: syncConfig.sourceLabel,
      paymentStatus: status,
      originalAmount: amount,
      openAmount: open ? amount : 0,
      settleStatus: open ? syncConfig.openStatus : syncConfig.settledStatus,
    };
    // 飞书日期列不接受空字符串；没有值就不写，已有值保持不动。
    if (occurredAt) patch.occurredAt = occurredAt;
    if (settled) {
      const settledAt = dateValue(fields[payment.fields.receivedAt]);
      if (settledAt) patch.settledAt = settledAt;
    }
    if (entryIds[0]) patch.salesEntry = relation(entryIds[0]);
    if (open) {
      patch.businessType = status === syncConfig.statuses.retained ? syncConfig.types.retained : syncConfig.types.unpaid;
      if (purchaseContent) patch.purchaseContent = purchaseContent;
    }
    return { patch, open, settled, amount };
  };

  const applyOne = async (paymentRecord, maps, contentByEntry, stats) => {
    const fields = paymentRecord.fields || {};
    const status = textOf(fields[payment.fields.status]);
    const transactionId = textOf(fields[payment.fields.receiptId]);
    const existing = existingOf(paymentRecord, transactionId, maps);
    const entryIds = strictLinkedRecordIds(fields[payment.fields.salesEntry]);
    const content = contentByEntry.get(entryIds[0]) || '';
    const prepared = patchOf(paymentRecord, status, content);
    if (!prepared) return;
    if (prepared.skip) {
      stats.skipped += 1;
      return;
    }
    // 已收款 / 已退款：只结算已有行，不新建。
    if (prepared.settled && !existing) return;
    if (prepared.open && prepared.amount <= 0) {
      stats.skipped += 1;
      return;
    }
    if (existing) {
      await gateway.update('customerFunds', existing.record_id, prepared.patch);
      stats.updated += 1;
      if (prepared.settled) stats.settled += 1;
      return;
    }
    // 新建时明确把客户/联系方式留空；更新时绝不带这两个键，避免覆盖页面已填内容。
    const created = await gateway.create('customerFunds', { ...prepared.patch, customer: '', contact: '' });
    const record = { record_id: created?.recordId || created?.record_id || '', fields: prepared.patch };
    maps.byTransactionId.set(transactionId, record);
    maps.byPaymentRecordId.set(paymentRecord.record_id, record);
    stats.created += 1;
  };

  const syncRows = async ({ recordIds = null, reason = 'manual' } = {}) => {
    const payments = await readPayments();
    const selected = recordIds
      ? payments.filter((record) => recordIds.has(record.record_id))
      : payments;
    const funds = await readFunds();
    const maps = mapsOf(funds);
    const openEntryIds = selected
      .filter((record) => {
        const fields = record.fields || {};
        const status = textOf(fields[payment.fields.status]);
        return syncConfig.openStatuses.includes(status)
          && numberOrZero(fields[payment.fields.amount]) > 0;
      })
      .flatMap((record) => strictLinkedRecordIds((record.fields || {})[payment.fields.salesEntry]));
    const contentByEntry = await readPurchaseContent(openEntryIds);
    const stats = { reason, scanned: selected.length, created: 0, updated: 0, settled: 0, skipped: 0 };
    for (const record of selected) {
      await applyOne(record, maps, contentByEntry, stats);
    }
    logInfo('workbench.customer_funds.sync.completed', stats);
    return stats;
  };

  const syncAll = () => runExclusive(() => syncRows({ reason: 'backfill' }));

  const handleTableChanges = (actionList = []) => runExclusive(async () => {
    const recordIds = new Set(
      (Array.isArray(actionList) ? actionList : [])
        .filter((action) => action?.record_id && action.action !== 'record_deleted')
        .map((action) => action.record_id),
    );
    if (!recordIds.size) return { reason: 'event', scanned: 0, created: 0, updated: 0, settled: 0, skipped: 0 };
    return syncRows({ recordIds, reason: 'event' });
  });

  return { syncAll, handleTableChanges };
};

module.exports = { createCustomerFundsSyncService };
