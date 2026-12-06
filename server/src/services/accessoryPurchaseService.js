'use strict';

/** 配品采购：报货 / 验收。只写供应主表 + 配品采购明细；不碰库存。 */
const { V1BitableGateway, linkedRecordIds } = require('./v1BitableGateway');
const { V1ReferenceResolver } = require('./v1ReferenceResolver');
const { PurchaseBatchNoGenerator } = require('./purchaseBatchNoGenerator');
const { createOnceByKey } = require('../infrastructure/idempotencyKey');
const { personPatch } = require('./personFieldService');
const { relation } = require('./v1ReferenceResolver');
const { PURCHASE_BEHAVIORS } = require('../config/purchaseBehaviors');
const { purchaseKindOf, PURCHASE_KIND_TEXTS } = require('../config/purchaseKinds');
const { logInfo, logWarn } = require('../utils/logger');

const positiveInt = (value) => {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const pickName = (row, fields) => String(row?.fields?.[fields.name] ?? '').trim();

const createAccessoryPurchaseService = (options = {}) => {
  const gateway = options.gateway || new V1BitableGateway();
  const kind = options.kind || purchaseKindOf('accessory');
  const batchNoGenerator = options.batchNoGenerator || new PurchaseBatchNoGenerator({ gateway });
  const references = options.references || new V1ReferenceResolver(gateway);
  const now = options.now || (() => new Date());

  const supplierFields = () => require('../config/v1BitableSchema').V1_BITABLE_SCHEMA.tables.supplier.fields;
  const detailFields = () => require('../config/v1BitableSchema').V1_BITABLE_SCHEMA.tables.accessoryPurchaseDetail.fields;
  const batchFields = () => require('../config/v1BitableSchema').V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;

  const listSuppliers = async () => {
    const fields = supplierFields();
    const rows = await gateway.listAll('supplier');
    return (rows || []).map((row) => ({ recordId: row.record_id, name: pickName(row, fields), accessory: row.fields?.[fields.accessorySupplier] === true }))
      .filter((row) => row.accessory && row.name);
  };

  const listAccessories = async () => {
    const fields = require('../config/v1BitableSchema').V1_BITABLE_SCHEMA.tables.accessory.fields;
    const rows = await gateway.listAll('accessory');
    return (rows || []).map((row) => ({ recordId: row.record_id, name: pickName(row, fields), cost: row.fields?.[fields.cost] ?? null }))
      .filter((row) => row.name);
  };

  const createReport = async ({ openId, supplierId, lines = [], requestId = '', submitKey = '' } = {}) => {
    const supplier = (await listSuppliers()).find((row) => row.recordId === String(supplierId || ''));
    if (!supplier) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.supplierRequired), { statusCode: 400 });
    if (!Array.isArray(lines) || !lines.length) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.linesRequired), { statusCode: 400 });
    const fields = detailFields();
    const accessories = await listAccessories();
    const accessoryById = new Map(accessories.map((row) => [row.recordId, row]));
    const normalized = lines.map((line) => {
      const accessory = accessoryById.get(String(line.accessoryId || ''));
      const quantity = positiveInt(line.quantity);
      if (!accessory) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.accessoryRequired), { statusCode: 400 });
      if (!quantity) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.quantityRequired), { statusCode: 400 });
      return { accessory, quantity, specification: String(line.specification || '').trim() };
    });
    const behavior = await references.resolveBehavior(PURCHASE_BEHAVIORS.order);
    const key = 'accessory_purchase:' + String(openId || '') + ':' + String(submitKey || requestId || now().toISOString());
    const generated = await batchNoGenerator.next({ source: 'accessory_purchase', supplierName: supplier.name });
    const batch = await createOnceByKey({
      gateway, tableKey: 'purchaseOrderBatch', keyField: 'idempotencyKey',
      keyValue: key, label: PURCHASE_KIND_TEXTS.reportLabel, correlation: { batch_no: generated.batchNo },
      values: {
        batchNo: generated.batchNo,
        purchaseType: kind.label,
        behavior: relation(behavior.recordId),
        ...personPatch({ tableKey: 'purchaseOrderBatch', fieldKey: 'reportedBy', operatorOpenId: openId }),
        idempotencyKey: key,
      },
    });
    const batchRecordId = batch.recordId;
    if (!batch.reused) {
      const rows = normalized.map((line, index) => ({
        detailId: generated.batchNo + '-' + String(index + 1).padStart(2, '0'),
        batchNo: relation(batchRecordId),
        accessory: relation(line.accessory.recordId),
        specification: line.specification,
        quantity: line.quantity,
      }));
      await gateway.createBatch('accessoryPurchaseDetail', rows, { correlation: { batch_no: generated.batchNo } });
    }
    logInfo('accessory.purchase.reported', { batch_no: generated.batchNo, record_id: batchRecordId, lines: normalized.length });
    return { ok: true, batchNo: generated.batchNo, batchRecordId, reused: batch.reused === true, lineCount: normalized.length };
  };

  return { listSuppliers, listAccessories, createReport };
};

module.exports = { createAccessoryPurchaseService };
