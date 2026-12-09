'use strict';

/**
 * 自建配品销售建单（2026-11-24）。
 *
 * 结构：
 *   1 条 S交易明细（整单金额 / 收款方式 / 实际录单人）
 *   N 条「配品销售」明细（名称 / 数量 / 交易明细关联 / 录单人）
 *
 * 编号：
 *   S交易明细号 PX-YYYYMMDD-NNNN（复用 salesOrderNo 的日期 + 当天序号 + 撞号重试）
 *   明细号 = S交易明细号-01/-02（不单独取号）
 */
const path = require('node:path');
const { allocateSalesOrderNo } = require('./salesOrderNo');
const { getSharedSalesOrderNoCache } = require('./salesOrderNoCache');
const { personPatch } = require('./personFieldService');
const { relation } = require('./v1ReferenceResolver');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { textValue } = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { ACCESSORY_SALE } = require('../config/accessorySale');

const POSITIVE_INT = (value) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

const PX_ORDER_NO_FILE = path.join(__dirname, '..', '..', 'data', 'sales_order_no_cache_px.json');

/** 配品 S 单的共享取号器（PX 前缀，独立文件；与 XSD 不共享号域）。 */
const createAccessoryOrderNoCache = ({ gateway, now = () => Date.now() } = {}) => {
  const receiptField = V1_BITABLE_SCHEMA.tables.paymentRecord.fields.receiptId;
  const readExistingNos = async (dateStamp) => {
    const filter = `CurrentValue.[${receiptField}].contains("PX-${dateStamp}")`;
    const records = typeof gateway.listByFilter === 'function'
      ? await gateway.listByFilter('paymentRecord', filter)
      : await gateway.listAll('paymentRecord');
    return (records || []).map((record) => textValue(record.fields?.[receiptField])).filter(Boolean);
  };
  return getSharedSalesOrderNoCache({
    gateway, file: PX_ORDER_NO_FILE, prefix: 'PX', now, readExistingNos,
  });
};

const createAccessorySaleOrderService = ({ gateway, now = () => Date.now(), orderNoCache = null } = {}) => {
  if (!gateway) throw new Error('AccessorySaleOrderService requires gateway');
  const payment = V1_BITABLE_SCHEMA.tables.paymentRecord;
  const detail = V1_BITABLE_SCHEMA.tables.accessorySale;
  if (!payment?.tableId || !detail?.tableId) throw new Error('配品销售表未配置');

  const listReceiptIds = async () => {
    const records = await gateway.listAll('paymentRecord');
    return (records || []).map((record) => textValue(record.fields?.[payment.fields.receiptId])).filter(Boolean);
  };

  const create = async ({
    items = [], amount, methodRecordId = '', operatorOpenId = '', correlation = {},
  } = {}) => {
    const list = (Array.isArray(items) ? items : []).map((item) => ({
      accessoryRecordId: String(item?.accessoryRecordId || '').trim(),
      quantity: POSITIVE_INT(item?.quantity),
      amount: Number(item?.amount),
    }));
    if (!list.length || list.some((item) => !item.accessoryRecordId || !item.quantity
      || !Number.isFinite(item.amount) || item.amount < 0)) {
      return { ok: false, code: 'invalid_items' };
    }
    const unique = new Set(list.map((item) => item.accessoryRecordId));
    if (unique.size !== list.length) return { ok: false, code: 'duplicate_item' };
    const total = Number(amount);
    if (!Number.isFinite(total) || total <= 0) return { ok: false, code: 'invalid_amount' };
    // 2026-12-08（业务负责人）：合计必须等于各行小计之和（页面已改成自动合计，
    //   这里再拦一道，杜绝「配品销售金额」与「S交易明细金额」对不上）。
    const linesTotal = Math.round(list.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
    if (Math.abs(linesTotal - Math.round(total * 100) / 100) > 0.005) {
      return { ok: false, code: 'amount_mismatch', linesTotal };
    }
    if (!methodRecordId) return { ok: false, code: 'method_missing' };
    // 销售日由飞书创建时间自动生成；occurredAt 只用于收款「收付日」。
    const occurredAt = now();

    let paymentRecordId = '';
    let orderNo = '';
    let allocation;
    if (orderNoCache && typeof orderNoCache.next === 'function') {
      // ⭐ 2026-12-04：共享 PX 取号（启动/跨天校准一次，之后 0 次飞书）。
      const reserved = await orderNoCache.next();
      orderNo = String(reserved?.orderNo || '').trim();
      if (!orderNo) return { ok: false, code: 'order_no_missing' };
      const created = await gateway.create('paymentRecord', {
        method: relation(methodRecordId),
        amount: total,
        tradeDirection: ACCESSORY_SALE.direction,
        status: ACCESSORY_SALE.status,
        receivedAt: occurredAt,
        receiptId: orderNo,
      }, { correlation });
      paymentRecordId = String(created?.recordId || '').trim();
      allocation = { ...reserved, orderNo };
    } else {
      allocation = await allocateSalesOrderNo({
        prefix: 'PX',
        now: new Date(now()),
        readExistingNos: listReceiptIds,
        writeOrderNo: async (candidate) => {
          if (!paymentRecordId) {
            const created = await gateway.create('paymentRecord', {
              method: relation(methodRecordId),
              amount: total,
              tradeDirection: ACCESSORY_SALE.direction,
              status: ACCESSORY_SALE.status,
              receivedAt: occurredAt,
              receiptId: candidate,
            }, { correlation });
            paymentRecordId = String(created?.recordId || '').trim();
            orderNo = candidate;
            return;
          }
          await gateway.update('paymentRecord', paymentRecordId, { receiptId: candidate }, { correlation });
          orderNo = candidate;
        },
      });
    }
    if (!paymentRecordId) return { ok: false, code: 'payment_create_failed' };

    const rows = list.map((item, index) => ({
      orderNo: orderNo + '-' + String(index + 1).padStart(2, '0'),
      item: relation(item.accessoryRecordId),
      quantity: item.quantity,
      amount: Math.round(item.amount * 100) / 100,
      payment: relation(paymentRecordId),
      // 「销售日」是飞书自动字段（创建时间），代码**不写**；occurredAt 只写收款「收付日」。
      ...personPatch({
        tableKey: 'accessorySale', fieldKey: 'operator', operatorOpenId,
      }),
    }));
    let created;
    try {
      created = await gateway.createBatch('accessorySale', rows, { correlation });
    } catch (error) {
      return {
        ok: false, code: 'detail_create_failed', orderNo, paymentRecordId,
        error: String(error?.message || error),
      };
    }
    return {
      ok: true,
      orderNo,
      paymentRecordId,
      details: (created || []).map((row, index) => ({
        recordId: row?.recordId || '',
        orderNo: rows[index].orderNo,
      })),
      sequence: allocation.sequence,
    };
  };

  /**
   * 资金页配品：复用 PX 取号与配品销售行构造，但**不新建 S交易明细**。
   * 交易明细固定关联这张销售单已有的 S交易明细（调用方取第一条）。
   */
  // `append=true`（2026-12-09）：交割单分多次交付/收款时**追加**配品行 —— 不做
  //   「同一交易明细已有就复用」的查重（那是资金页一次成单的幂等）；重复提交的幂等由调用方按 task_id 保证。
  const createDetailsForExistingSale = async ({
    paymentRecordId = '', items = [], operatorOpenId = '', correlation = {}, append = false,
  } = {}) => {
    const linkId = String(paymentRecordId || '').trim();
    if (!linkId) return { ok: false, code: 'payment_record_missing' };
    const list = (Array.isArray(items) ? items : []).map((item) => ({
      accessoryRecordId: String(item?.accessoryRecordId || item?.accessory_record_id || '').trim(),
      quantity: POSITIVE_INT(item?.quantity),
      amount: Number(item?.amount),
    }));
    if (!list.length || list.some((item) => !item.accessoryRecordId || !item.quantity
      || !Number.isFinite(item.amount) || item.amount < 0)) {
      return { ok: false, code: 'invalid_items' };
    }
    const unique = new Set(list.map((item) => item.accessoryRecordId));
    if (unique.size !== list.length) return { ok: false, code: 'duplicate_item' };
    if (!append) {
      const existing = (await gateway.listAll('accessorySale') || []).filter((row) =>
        strictLinkedRecordIds(row?.fields?.[detail.fields.payment]).includes(linkId));
      if (existing.length) return { ok: true, reused: true, paymentRecordId: linkId, details: existing.map((row) => ({ recordId: row.record_id })) };
    }
    if (!orderNoCache || typeof orderNoCache.next !== 'function') return { ok: false, code: 'order_no_cache_missing' };
    const reserved = await orderNoCache.next();
    const orderNo = String(reserved?.orderNo || '').trim();
    if (!orderNo) return { ok: false, code: 'order_no_missing' };
    const rows = list.map((item, index) => ({
      orderNo: orderNo + '-' + String(index + 1).padStart(2, '0'),
      item: relation(item.accessoryRecordId),
      quantity: item.quantity,
      amount: Math.round(item.amount * 100) / 100,
      payment: relation(linkId),
      ...personPatch({ tableKey: 'accessorySale', fieldKey: 'operator', operatorOpenId }),
    }));
    let created;
    try {
      created = await gateway.createBatch('accessorySale', rows, { correlation });
    } catch (error) {
      return { ok: false, code: 'detail_create_failed', orderNo, error: String(error?.message || error) };
    }
    return {
      ok: true,
      reused: false,
      orderNo,
      paymentRecordId: linkId,
      details: (created || []).map((row, index) => ({ recordId: row?.recordId || '', orderNo: rows[index].orderNo })),
      sequence: reserved.sequence,
    };
  };

  return { create, createDetailsForExistingSale };
};

module.exports = { createAccessorySaleOrderService, createAccessoryOrderNoCache, PX_ORDER_NO_FILE };
