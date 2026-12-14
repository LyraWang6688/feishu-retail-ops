'use strict';

/**
 * 确认单弹窗「配品 / 赠品行」（2026-12-09）。
 *
 * 把这部分从 `salesCorrectionService` 抽出来（文件大小门禁：既有文件净增 ≤ 100 行）：
 *   · 读：本单的「配品销售」（挂 S交易明细）+「赠品管理」（挂关联销售）；
 *   · 写：配品 → 复用 `accessorySaleOrderService.createDetailsForExistingSale`；
 *          赠品 → 复用 `giftRecordService.syncForSale`（按销售单号查重）；
 *   · 幂等：内容没变 ⇒ 调用方整段跳过；变了 ⇒ 先删旧行再写新行。
 *
 * 本模块**不碰销售主表**（文本 / 配品总额仍由调用方写）。
 */
const { textValue } = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { readConfigTable } = require('./mirror/configRead');

const openCorrectionRows = async ({
  gateway, config, money, salesEntryRecordId, paymentRows = [],
  accessorySaleService, giftRecordWriter,
} = {}) => {
  const accessorySaleFields = gateway.table('accessorySale').fields;
  const giftFields = gateway.table('giftRecord').fields;
  const accessoryTable = gateway.table('accessory');
  const [accessorySaleRows, giftRecordRows, accessoryTableRows] = await Promise.all([
    gateway.listAll('accessorySale').catch(() => []),
    gateway.listAll('giftRecord').catch(() => []),
    readConfigTable({ gateway, tableKey: 'accessory' }).catch(() => []),
  ]);
  const nameById = new Map((accessoryTableRows || []).map((row) => [
    row.record_id, textValue(row.fields?.[accessoryTable.fields.name]).trim(),
  ]));
  const paymentIds = new Set(paymentRows.map((row) => row.record_id));
  const accessoryRows = (accessorySaleRows || [])
    .filter((row) => strictLinkedRecordIds(row?.fields?.[accessorySaleFields.payment]).some((id) => paymentIds.has(id)))
    .map((row) => {
      const accessoryRecordId = strictLinkedRecordIds(row?.fields?.[accessorySaleFields.item])[0] || '';
      return {
        recordId: row.record_id,
        accessoryRecordId,
        name: nameById.get(accessoryRecordId) || '',
        quantity: Number(textValue(row?.fields?.[accessorySaleFields.quantity]) || 0),
        amount: Number(textValue(row?.fields?.[accessorySaleFields.amount]) || 0),
      };
    });
  const giftRows = (giftRecordRows || [])
    .filter((row) => strictLinkedRecordIds(row?.fields?.[giftFields.salesEntry]).includes(salesEntryRecordId))
    .map((row) => {
      const accessoryRecordId = strictLinkedRecordIds(row?.fields?.[giftFields.gift])[0] || '';
      return {
        recordId: row.record_id,
        accessoryRecordId,
        name: nameById.get(accessoryRecordId) || '',
        quantity: Number(textValue(row?.fields?.[giftFields.quantity]) || 0),
      };
    });

  const normalizeAccessoryRows = (rows) => {
    const out = (Array.isArray(rows) ? rows : []).map((row) => {
      const accessoryRecordId = String(row?.accessoryRecordId || row?.accessory_record_id || '').trim();
      const quantity = Number(row?.quantity);
      if (!accessoryRecordId || !Number.isInteger(quantity) || quantity <= 0) {
        throw new Error(config.texts.accessoryRowInvalid);
      }
      return {
        accessoryRecordId,
        quantity,
        amount: money(row?.amount, config.labels.accessoryAmount),
        name: nameById.get(accessoryRecordId) || String(row?.name || '').trim(),
      };
    });
    if (new Set(out.map((row) => row.accessoryRecordId)).size !== out.length) {
      throw new Error(config.texts.accessoryRowDuplicated);
    }
    return out;
  };

  const normalizeGiftRows = (rows) => {
    const out = (Array.isArray(rows) ? rows : []).map((row) => {
      const accessoryRecordId = String(row?.recordId || row?.accessoryRecordId || row?.accessory_record_id || '').trim();
      const quantity = Number(row?.quantity);
      if (!accessoryRecordId || !Number.isInteger(quantity) || quantity <= 0) {
        throw new Error(config.texts.giftRowInvalid);
      }
      return { accessoryRecordId, quantity, name: nameById.get(accessoryRecordId) || String(row?.name || '').trim() };
    });
    if (new Set(out.map((row) => row.accessoryRecordId)).size !== out.length) {
      throw new Error(config.texts.giftRowDuplicated);
    }
    return out;
  };

  const text = (rows) => (rows || []).map((row) => String(row.name || '') + '×' + row.quantity).join('、');
  const signature = (rows, keys) => (rows || []).map((row) => keys.map((key) => row[key]).join('|')).sort().join(',');
  const accessorySignature = (rows) => signature(rows, ['accessoryRecordId', 'quantity', 'amount']);
  const giftSignature = (rows) => signature(rows, ['accessoryRecordId', 'quantity']);

  /** 配品：先删旧行，再挂到本单第一条 S交易明细上写。 */
  const replaceAccessory = async ({ nextRows, operatorOpenId = '', requestId = '' } = {}) => {
    const oldIds = accessoryRows.map((row) => row.recordId).filter(Boolean);
    if (oldIds.length && typeof gateway.deleteBatch === 'function') {
      await gateway.deleteBatch('accessorySale', oldIds, { correlation: { request_id: requestId, sales_entry_record_id: salesEntryRecordId } });
    }
    if (!nextRows.length) return;
    const pf = gateway.table('paymentRecord').fields;
    const fresh = (await gateway.listAll('paymentRecord')).filter((row) =>
      strictLinkedRecordIds(row.fields?.[pf.salesEntry]).includes(salesEntryRecordId));
    const paymentRecordId = fresh.map((row) => row.record_id).filter(Boolean)[0] || '';
    if (!paymentRecordId) throw new Error(config.texts.accessoryNeedsPayment);
    const written = await accessorySaleService().createDetailsForExistingSale({
      paymentRecordId,
      items: nextRows.map((row) => ({
        accessoryRecordId: row.accessoryRecordId, quantity: row.quantity, amount: row.amount,
      })),
      operatorOpenId,
      correlation: { request_id: requestId, sales_entry_record_id: salesEntryRecordId },
    });
    if (!written?.ok) throw new Error(config.texts.accessoryWriteFailed + '：' + String(written?.code || 'unknown'));
    accessoryRows.splice(0, accessoryRows.length);
  };

  /** 赠品：先删旧行，再走 giftRecordService（单号查重；旧行已删）。 */
  const replaceGift = async ({ nextRows, orderNo = '', requestId = '' } = {}) => {
    const oldIds = giftRows.map((row) => row.recordId).filter(Boolean);
    if (oldIds.length && typeof gateway.deleteBatch === 'function') {
      await gateway.deleteBatch('giftRecord', oldIds, { correlation: { request_id: requestId, sales_entry_record_id: salesEntryRecordId } });
    }
    if (!nextRows.length) return;
    const out = await giftRecordWriter().syncForSale({
      salesEntryRecordId,
      orderNo,
      gifts: nextRows.map((row) => ({ recordId: row.accessoryRecordId, quantity: row.quantity })),
      correlation: { request_id: requestId, sales_entry_record_id: salesEntryRecordId },
    });
    if (out?.ok === false) throw new Error(config.texts.giftWriteFailed + '：' + String(out.reason || 'unknown'));
    giftRows.splice(0, giftRows.length);
  };

  return {
    accessoryRows, giftRows,
    normalizeAccessoryRows, normalizeGiftRows, text,
    accessorySignature, giftSignature,
    replaceAccessory, replaceGift,
  };
};


/** 把「本单已有的配品行 / 赠品行」挂到订单列表上（只读；弹窗靠它先显示旧行）。 */
const attachRowLists = async ({ gateway, orders = [] } = {}) => {
  const accessorySaleFields = gateway.table('accessorySale').fields;
  const giftFields = gateway.table('giftRecord').fields;
  const accessoryTable = gateway.table('accessory');
  const [accessorySaleRows, giftRecordRows, accessoryTableRows] = await Promise.all([
    gateway.listAll('accessorySale').catch(() => []),
    gateway.listAll('giftRecord').catch(() => []),
    readConfigTable({ gateway, tableKey: 'accessory' }).catch(() => []),
  ]);
  const nameById = new Map((accessoryTableRows || []).map((row) => [
    row.record_id, textValue(row.fields?.[accessoryTable.fields.name]).trim(),
  ]));
  for (const order of orders) {
    const paymentIds = new Set((order.payments || []).map((row) => String(row?.record_id || '')).filter(Boolean));
    order.accessory_rows = (accessorySaleRows || [])
      .filter((row) => strictLinkedRecordIds(row?.fields?.[accessorySaleFields.payment]).some((id) => paymentIds.has(id)))
      .map((row) => {
        const accessoryRecordId = strictLinkedRecordIds(row?.fields?.[accessorySaleFields.item])[0] || '';
        return {
          recordId: row.record_id,
          accessoryRecordId,
          name: nameById.get(accessoryRecordId) || '',
          quantity: Number(textValue(row?.fields?.[accessorySaleFields.quantity]) || 0),
          amount: Number(textValue(row?.fields?.[accessorySaleFields.amount]) || 0),
        };
      });
    order.gift_rows = (giftRecordRows || [])
      .filter((row) => strictLinkedRecordIds(row?.fields?.[giftFields.salesEntry]).includes(order.record_id))
      .map((row) => {
        const accessoryRecordId = strictLinkedRecordIds(row?.fields?.[giftFields.gift])[0] || '';
        return {
          recordId: row.record_id,
          accessoryRecordId,
          name: nameById.get(accessoryRecordId) || '',
          quantity: Number(textValue(row?.fields?.[giftFields.quantity]) || 0),
        };
      });
  }
  return orders;
};
module.exports = { openCorrectionRows, attachRowLists };
