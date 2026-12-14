'use strict';

/**
 * 交割单「配品 / 赠品」行的**追加**写入件（2026-12-09）。
 *
 * 口径（业务负责人 2026-12-09）：
 *   · 交付 / 付款的弹窗里都能加配品、赠品；**每次只填这一次送的**，系统**追加**（不覆盖旧行）；
 *   · 配品金额必须 > 0；赠品不带金额；
 *   · 配品金额要加到「未收款」上（由调用方先把未收行抬高，这里只负责写行）；
 *   · 写失败**不影响**交付 / 收款本身（调用方只记 warn）。
 *
 * 幂等：追加模式没有"按单查重"，靠 **task_id 标记**（同一个异步任务重放 ⇒ 跳过）。
 *
 * 复用（不新造）：配品 → `createDetailsForExistingSale({ append: true })`；
 *                  赠品 → `syncForSale({ append: true })`。
 */
const path = require('node:path');
const { textValue } = require('./v1BitableGateway');
const { JsonTaskStore } = require('../infrastructure/jsonTaskStore');
const { readConfigTable } = require('./mirror/configRead');
const { createAccessorySaleOrderService, createAccessoryOrderNoCache } = require('./accessorySaleOrderService');
const { createGiftRecordService } = require('./giftRecordService');
const { DELIVERY_ROWS } = require('../config/salesDeliveryPage');
const { logInfo, logWarn } = require('../utils/logger');

const appendText = (current, addition) => {
  const left = String(current || '').trim();
  const right = String(addition || '').trim();
  return [left, right].filter(Boolean).join('、');
};

const createSalesDeliveryRowAppender = ({
  gateway, accessorySales, giftRecords, store, now = () => Date.now(),
} = {}) => {
  if (!gateway) throw new Error('SalesDeliveryRowAppender requires gateway');
  const taskStore = store || new JsonTaskStore({
    dir: path.join(__dirname, '../../data/sales_delivery_row_appends'), idField: 'task_id',
  });
  let accessoryInstance = accessorySales || null;
  let giftInstance = giftRecords || null;
  const accessorySaleService = () => {
    if (!accessoryInstance) {
      accessoryInstance = createAccessorySaleOrderService({
        gateway, orderNoCache: createAccessoryOrderNoCache({ gateway }),
      });
    }
    return accessoryInstance;
  };
  const giftRecordService = () => {
    if (!giftInstance) giftInstance = createGiftRecordService({ gateway });
    return giftInstance;
  };

  const normalizeAccessoryRows = (rows) => (Array.isArray(rows) ? rows : []).map((row) => {
    const accessoryRecordId = String(row?.accessoryRecordId || row?.accessory_record_id || '').trim();
    const quantity = Number(row?.quantity);
    const amount = Number(row?.amount);
    if (!accessoryRecordId || !Number.isInteger(quantity) || quantity <= 0) {
      throw new Error(DELIVERY_ROWS.errors.accessoryRowInvalid);
    }
    if (!Number.isFinite(amount) || amount <= 0) throw new Error(DELIVERY_ROWS.errors.accessoryAmountInvalid);
    return { accessoryRecordId, quantity, amount: Math.round(amount * 100) / 100 };
  });

  const normalizeGiftRows = (rows) => (Array.isArray(rows) ? rows : []).map((row) => {
    const accessoryRecordId = String(row?.recordId || row?.accessoryRecordId || row?.accessory_record_id || '').trim();
    const quantity = Number(row?.quantity);
    if (!accessoryRecordId || !Number.isInteger(quantity) || quantity <= 0) {
      throw new Error(DELIVERY_ROWS.errors.giftRowInvalid);
    }
    return { accessoryRecordId, quantity };
  });

  const nameOfRows = async (rows) => {
    if (!rows.length) return [];
    const table = gateway.table('accessory');
    const list = await readConfigTable({ gateway, tableKey: 'accessory' }).catch(() => []);
    const names = new Map((list || []).map((row) => [row.record_id, textValue(row.fields?.[table.fields.name]).trim()]));
    return rows.map((row) => names.get(row.accessoryRecordId) || '');
  };

  /**
   * @returns {Promise<{ok:boolean, skipped?:boolean, accessoryTotal:number, accessoryIds:string[], giftIds:string[]}>}
   */
  const appendForSale = async ({
    salesEntryRecordId = '', orderNo = '', accessoryRows = [], giftRows = [],
    paymentRecordId = '', taskId = '', operatorOpenId = '', correlation = {},
  } = {}) => {
    const entryId = String(salesEntryRecordId || '').trim();
    if (!entryId) return { ok: true, skipped: true, accessoryTotal: 0, accessoryIds: [], giftIds: [] };
    const accessories = normalizeAccessoryRows(accessoryRows);
    const gifts = normalizeGiftRows(giftRows);
    const accessoryTotal = Math.round(accessories.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
    if (!accessories.length && !gifts.length) {
      return { ok: true, skipped: true, accessoryTotal: 0, accessoryIds: [], giftIds: [] };
    }
    const key = String(taskId || '').trim();
    if (key) {
      const existing = await taskStore.get(key).catch(() => null);
      if (existing) {
        logInfo('sales.delivery.rows.skipped_existing', {
          task_id: key, sales_entry_record_id: entryId, ...correlation,
        });
        return { ok: true, skipped: true, reused: true, accessoryTotal, accessoryIds: [], giftIds: [] };
      }
    }

    const accessoryIds = [];
    if (accessories.length) {
      if (!paymentRecordId) throw new Error(DELIVERY_ROWS.errors.paymentRecordMissing);
      const written = await accessorySaleService().createDetailsForExistingSale({
        paymentRecordId,
        items: accessories.map((row) => ({ accessoryRecordId: row.accessoryRecordId, quantity: row.quantity, amount: row.amount })),
        operatorOpenId,
        append: true,
        correlation: { ...correlation, sales_entry_record_id: entryId, task_id: key },
      });
      if (!written?.ok) throw new Error(DELIVERY_ROWS.errors.accessoryWriteFailed + '：' + String(written?.code || 'unknown'));
      for (const detail of written.details || []) accessoryIds.push(detail.recordId);
    }

    const giftIds = [];
    if (gifts.length) {
      const written = await giftRecordService().syncForSale({
        salesEntryRecordId: entryId,
        orderNo,
        gifts: gifts.map((row) => ({ recordId: row.accessoryRecordId, quantity: row.quantity })),
        append: true,
        correlation: { ...correlation, sales_entry_record_id: entryId, task_id: key },
      });
      if (written?.ok === false) throw new Error(DELIVERY_ROWS.errors.giftWriteFailed + '：' + String(written?.reason || 'unknown'));
    }

    // 主表：「配品」文本追加、「配品总额」累加（赠品同理）——与扫码销售写的同两列。
    const entryFields = gateway.table('salesEntry').fields;
    const master = await gateway.get('salesEntry', entryId).catch(() => null);
    const patch = {};
    if (accessories.length) {
      const names = await nameOfRows(accessories);
      patch.accessory = appendText(textValue(master?.fields?.[entryFields.accessory]), accessories.map((row, index) => (names[index] || '') + '×' + row.quantity).join('、'));
      patch.accessoryAmount = Math.round((Number(textValue(master?.fields?.[entryFields.accessoryAmount]) || 0) + accessoryTotal) * 100) / 100;
    }
    if (gifts.length) {
      const names = await nameOfRows(gifts);
      patch.gift = appendText(textValue(master?.fields?.[entryFields.gift]), gifts.map((row, index) => (names[index] || '') + '×' + row.quantity).join('、'));
    }
    if (Object.keys(patch).length) await gateway.update('salesEntry', entryId, patch, { correlation: { ...correlation, sales_entry_record_id: entryId } });

    if (key) {
      await taskStore.create({
        task_id: key, sales_entry_record_id: entryId, at: now(),
        accessory_ids: accessoryIds, gift_ids: giftIds, accessory_total: accessoryTotal,
      }).catch((error) => logWarn('sales.delivery.rows.marker_failed', {
        task_id: key, error: String(error?.message || error),
      }));
    }
    logInfo('sales.delivery.rows.appended', {
      task_id: key, sales_entry_record_id: entryId, accessory_count: accessories.length,
      gift_count: gifts.length, accessory_total: accessoryTotal, ...correlation,
    });
    return { ok: true, skipped: false, accessoryTotal, accessoryIds, giftIds };
  };

  return { appendForSale, normalizeAccessoryRows, normalizeGiftRows };
};

module.exports = { createSalesDeliveryRowAppender };
