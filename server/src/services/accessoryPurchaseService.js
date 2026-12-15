'use strict';

/** 配品采购：报货 / 验收。只写供应主表 + 配品采购明细；不碰库存。 */
const { V1BitableGateway, textValue } = require('./v1BitableGateway');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { V1ReferenceResolver, relation } = require('./v1ReferenceResolver');
const { PurchaseBatchNoGenerator } = require('./purchaseBatchNoGenerator');
const { createPurchaseTransactionService } = require('./purchaseTransactionService');
const { PurchaseOrderBatchService } = require('./purchaseOrderBatchService');
const { createAccessoryPurchaseDocumentService } = require('./accessoryPurchaseDocumentService');
const { listAccessories: listConfiguredAccessories } = require('./accessoryConfigService');
const { createOnceByKey } = require('../infrastructure/idempotencyKey');
const { personPatch } = require('./personFieldService');
const { PURCHASE_BEHAVIORS } = require('../config/purchaseBehaviors');
const { purchaseKindOf, PURCHASE_KIND_TEXTS } = require('../config/purchaseKinds');
const { logInfo, logWarn } = require('../utils/logger');
const { parseExpressFee, createPurchaseExpressFeeService } = require('./purchaseExpressFeeService');

const nonEmptyText = (value) => String(value ?? '').trim();
const positiveAmount = (value) => {
  const n = Number(String(value ?? '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};
const pickText = (row, field) => textValue(row?.fields?.[field]).trim();

const createAccessoryPurchaseService = (options = {}) => {
  const gateway = options.gateway || new V1BitableGateway();
  const kind = options.kind || purchaseKindOf('accessory');
  const batchNoGenerator = options.batchNoGenerator || new PurchaseBatchNoGenerator({ gateway });
  const references = options.references || new V1ReferenceResolver(gateway);
  const paymentTransactions = options.paymentTransactions || createPurchaseTransactionService({ gateway });
  const documents = options.documents || createAccessoryPurchaseDocumentService({ gateway, client: options.client });
  const expressFeeLedger = options.expressFeeLedger || createPurchaseExpressFeeService({ gateway });
  const orderBatches = options.orderBatches || new PurchaseOrderBatchService({ gateway });
  const now = options.now || (() => new Date());

  const tables = () => V1_BITABLE_SCHEMA.tables;
  const supplierFields = () => tables().supplier.fields;
  const detailFields = () => tables().accessoryPurchaseDetail.fields;
  const batchFields = () => tables().purchaseOrderBatch.fields;

  const listSuppliers = async () => {
    const fields = supplierFields();
    const rows = await gateway.listAll('supplier');
    return (rows || []).map((row) => ({ recordId: row.record_id, name: pickText(row, fields.name), accessory: row.fields?.[fields.accessorySupplier] === true }))
      .filter((row) => row.accessory && row.name);
  };

  const listAccessories = async () => {
    // 复用配品配置的既有口径：销售数量降序，同销量按名称（与赠品下拉一致）。
    const rows = await listConfiguredAccessories(gateway);
    return (rows || []).map((row) => ({ recordId: row.recordId, name: row.name, cost: row.cost, salesQuantity: row.salesQuantity }))
      .filter((row) => row.name);
  };

  const findBatch = async (batchNo) => {
    const wanted = String(batchNo || '').trim();
    if (!wanted) return null;
    const rows = await gateway.listAll('purchaseOrderBatch');
    return (rows || []).find((row) => pickText(row, batchFields().batchNo) === wanted) || null;
  };

  const detailsOf = async (batchRecordId) => {
    const fields = detailFields();
    const rows = await gateway.listAll('accessoryPurchaseDetail');
    return (rows || []).filter((row) => (relationIds(row.fields?.[fields.batchNo]) || []).includes(String(batchRecordId || '')));
  };

  const relationIds = (cell) => {
    if (Array.isArray(cell)) {
      return cell.flatMap((item) => (Array.isArray(item?.record_ids) ? item.record_ids : [item?.record_id || item?.id]).filter(Boolean));
    }
    return [];
  };

  const listPending = async () => {
    const batches = await gateway.listAll('purchaseOrderBatch');
    const accessoryBatches = (batches || []).filter((row) => pickText(row, batchFields().purchaseType) === kind.label);
    const result = [];
    for (const batch of accessoryBatches) {
      const lines = await detailsOf(batch.record_id);
      const pending = lines.filter((line) => line.fields?.[detailFields().acceptanceStatus] !== true);
      if (!pending.length) continue;
      result.push({
        batchNo: pickText(batch, batchFields().batchNo), batchRecordId: batch.record_id,
        supplierName: pickText(batch, batchFields().supplier),
        lines: lines.map((line) => ({
          detailId: pickText(line, detailFields().detailId), detailRecordId: line.record_id,
          accessoryName: pickText(line, detailFields().accessory), specification: pickText(line, detailFields().specification),
          quantity: nonEmptyText(line.fields?.[detailFields().quantity]), accepted: line.fields?.[detailFields().acceptanceStatus] === true,
        })),
      });
    }
    return result;
  };

  const acceptLines = async ({ openId, batchNo, detailIds = [], amount, counterpartyDocuments = [], expressFee = 0 } = {}) => {
    const fee = parseExpressFee(expressFee);
    if (!fee.ok) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.expressFeeInvalid), { statusCode: 400 });
    const batch = await findBatch(batchNo);
    if (!batch) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.batchNotFound), { statusCode: 404 });
    if (pickText(batch, batchFields().purchaseType) !== kind.label) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.notAccessory), { statusCode: 400 });
    const wantedIds = [...new Set((Array.isArray(detailIds) ? detailIds : []).map((id) => String(id || '').trim()).filter(Boolean))];
    if (!wantedIds.length) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.detailNotFound), { statusCode: 400 });
    const lines = await detailsOf(batch.record_id);
    const selected = lines.filter((line) => wantedIds.includes(pickText(line, detailFields().detailId)));
    if (selected.length !== wantedIds.length) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.detailNotFound), { statusCode: 404 });
    const selectedRecordIds = new Set(selected.map((line) => line.record_id));
    const remaining = lines.filter((line) => !selectedRecordIds.has(line.record_id)
      && line.fields?.[detailFields().acceptanceStatus] !== true);
    if (remaining.length) {
      for (const line of selected) {
        if (line.fields?.[detailFields().acceptanceStatus] !== true) {
          await gateway.update('accessoryPurchaseDetail', line.record_id, { acceptanceStatus: true }, {
            correlation: { batch_no: batchNo, detail_id: pickText(line, detailFields().detailId) },
          });
        }
      }
      return { ok: true, completed: false, batchNo, acceptedCount: selected.length, remainingCount: remaining.length };
    }
    const actualAmount = positiveAmount(amount);
    if (!actualAmount) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.amountRequired), { statusCode: 400 });
    // 2026-12-10（业务负责人）：配品**全部明细验收完成**时，供应主表的「发生行为」必须改成「入库」。
    //   与鞋类验收同一份实现（PurchaseOrderBatchService.markArrived），不另写一套；
    //   金额/验收人和「行为=入库」一次写完（extraValues），避免半截状态。
    const inbound = await references.resolveBehavior(PURCHASE_BEHAVIORS.inbound);
    const inboundId = String(inbound?.recordId || '').trim();
    if (!inboundId) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.inboundBehaviorMissing), { statusCode: 500 });
    await orderBatches.markArrived(batchNo, {
      behaviorRecordId: inboundId,
      arrivalDate: now().toISOString(),
      extraValues: {
        actualAmount,
        ...personPatch({ tableKey: 'purchaseOrderBatch', fieldKey: 'acceptedBy', operatorOpenId: openId }),
      },
      correlation: { batch_no: batchNo },
    });
    const supplierName = pickText(batch, batchFields().supplier);
    const supplier = (await listSuppliers()).find((row) => row.name === supplierName);
    if (!supplier) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.supplierRecordMissing), { statusCode: 400 });
    await paymentTransactions.writeForSupplier({
      batchNo, batchRecordId: batch.record_id, supplierRecordId: supplier.recordId,
      correlation: { batch_no: batchNo, source: 'accessory_acceptance' },
    });
    if (Array.isArray(counterpartyDocuments) && counterpartyDocuments.length) {
      const orderBatches = new PurchaseOrderBatchService({ gateway });
      await orderBatches.writeCounterpartyDocument({
        batchNo, batchRecordId: batch.record_id, documents: counterpartyDocuments,
        correlation: { batch_no: batchNo, source: 'accessory_acceptance' },
      });
    }
    const document = await documents.deliver({
      batchNo, batchRecordId: batch.record_id, supplierName, amount: actualAmount, acceptance: true, openId,
      rows: lines.map((line) => ({
        accessoryName: pickText(line, detailFields().accessory),
        specification: pickText(line, detailFields().specification),
        quantity: nonEmptyText(line.fields?.[detailFields().quantity]),
      })),
    }).catch((error) => ({ ok: false, reason: error?.message || 'document_failed' }));
    for (const line of selected) {
      if (line.fields?.[detailFields().acceptanceStatus] !== true) {
        await gateway.update('accessoryPurchaseDetail', line.record_id, { acceptanceStatus: true }, {
          correlation: { batch_no: batchNo, detail_id: pickText(line, detailFields().detailId) },
        });
      }
    }
    logInfo('accessory.purchase.accepted', { batch_no: batchNo, record_id: batch.record_id, amount: actualAmount });
    await expressFeeLedger.recordForPurchase({ batchRecordId: batch.record_id, amount: fee.value, operatorOpenId: openId });
    return { ok: true, completed: true, batchNo, acceptedCount: selected.length, amount: actualAmount, document };
  };

  // 兼容单行验收调用：内部仍走批量入口，避免两套验收逻辑。
  const acceptLine = async ({ openId, batchNo, detailId, amount, counterpartyDocuments = [], expressFee = 0 } = {}) =>
    acceptLines({ openId, batchNo, detailIds: [detailId], amount, counterpartyDocuments, expressFee });

  const createReport = async ({ openId, supplierId, lines = [], requestId = '', submitKey = '' } = {}) => {
    const supplier = (await listSuppliers()).find((row) => row.recordId === String(supplierId || ''));
    if (!supplier) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.supplierRequired), { statusCode: 400 });
    if (!Array.isArray(lines) || !lines.length) throw Object.assign(new Error(PURCHASE_KIND_TEXTS.linesRequired), { statusCode: 400 });
    const fields = detailFields();
    const accessories = await listAccessories();
    const accessoryById = new Map(accessories.map((row) => [row.recordId, row]));
    const normalized = lines.map((line) => {
      const accessory = accessoryById.get(String(line.accessoryId || ''));
      const quantity = nonEmptyText(line.quantity);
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
    const existingDetails = batch.reused ? await detailsOf(batchRecordId) : [];
    if (!batch.reused || !existingDetails.length) {
      const rows = normalized.map((line, index) => ({
        detailId: generated.batchNo + '-' + String(index + 1).padStart(2, '0'),
        batchNo: relation(batchRecordId),
        accessory: relation(line.accessory.recordId),
        specification: line.specification,
        quantity: line.quantity,
      }));
      await gateway.createBatch('accessoryPurchaseDetail', rows, { correlation: { batch_no: generated.batchNo } });
    }
    let document = null;
    if (!batch.reused) {
      document = await documents.deliver({
        batchNo: generated.batchNo, batchRecordId, supplierName: supplier.name,
        rows: normalized.map((line) => ({ accessoryName: line.accessory.name, specification: line.specification, quantity: line.quantity })),
        openId,
      }).catch((error) => ({ ok: false, reason: error?.message || 'document_failed' }));
    }
    logInfo('accessory.purchase.reported', { batch_no: generated.batchNo, record_id: batchRecordId, lines: normalized.length });
    return { ok: true, batchNo: generated.batchNo, batchRecordId, reused: batch.reused === true, lineCount: normalized.length, document };
  };

  return { listSuppliers, listAccessories, listPending, createReport, acceptLine, acceptLines };
};

module.exports = { createAccessoryPurchaseService };
