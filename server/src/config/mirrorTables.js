'use strict';

/**
 * 本地镜像的表与字段登记（唯一来源）。
 *
 * 只登记「读取需要的字段」；附件字段不镜像；关联字段按原始 fields 形状保存。
 * 字段用 schema 的**语义键**，写库/读库都走同一套键。
 *
 * 目的：飞书接口月配额用尽（2026-12-13）。读走本地镜像，写仍直写飞书。
 */
const MIRROR_TABLES = Object.freeze({
  // ── Phase 1：配置与库存 ──────────────────────────────────────────────
  product: Object.freeze({
    fields: Object.freeze(['itemNo', 'number', 'color', 'price', 'cost', 'status', 'delisted', 'supplier', 'category', 'createdAt']),
    numberFields: Object.freeze(['price', 'cost']),
  }),
  color: Object.freeze({ fields: Object.freeze(['name']) }),
  sizeManagement: Object.freeze({ fields: Object.freeze(['size']) }),
  liveInventory: Object.freeze({
    fields: Object.freeze(['stockKey', 'product', 'size', 'state', 'season', 'category', 'updatedAt']),
    dateFields: Object.freeze(['updatedAt']),
  }),
  supplier: Object.freeze({
    fields: Object.freeze(['name', 'accessorySupplier', 'stock']),
    numberFields: Object.freeze(['stock']),
  }),
  paymentMethod: Object.freeze({ fields: Object.freeze(['name', 'voucher', 'enabled']) }),
  behavior: Object.freeze({ fields: Object.freeze(['name', 'code', 'stockDirection', 'moneyDirection', 'enabled']) }),

  // ── Phase 2：事务表 ─────────────────────────────────────────────────
  salesEntry: Object.freeze({
    fields: Object.freeze([
      'orderNo', 'sender', 'afterSalesBy', 'recordedAt', 'writeStatus', 'gift', 'remark',
      'afterSalesCount', 'afterSalesType', 'totalAmount', 'accessory', 'accessoryAmount',
      'salesDetails', 'paymentRecords',
    ]),
    dateFields: Object.freeze(['recordedAt']),
    numberFields: Object.freeze(['afterSalesCount', 'totalAmount', 'accessoryAmount']),
  }),
  salesDetail: Object.freeze({
    fields: Object.freeze([
      'detailId', 'product', 'size', 'soldAt', 'deliveredAt', 'salesEntry',
      'fulfillmentStatus', 'actualAmount', 'stockQuantity', 'listUnitPrice', 'tradeType',
    ]),
    dateFields: Object.freeze(['soldAt', 'deliveredAt']),
    numberFields: Object.freeze(['actualAmount', 'stockQuantity', 'listUnitPrice']),
  }),
  paymentRecord: Object.freeze({
    fields: Object.freeze([
      'salesEntry', 'method', 'tradeDirection', 'amount', 'status', 'receiptId', 'receivedAt', 'createdAt',
    ]),
    dateFields: Object.freeze(['receivedAt', 'createdAt']),
    numberFields: Object.freeze(['amount']),
  }),
  purchaseOrderBatch: Object.freeze({
    fields: Object.freeze([
      'batchNo', 'behavior', 'reportedBy', 'acceptedBy', 'createdAt', 'arrivalDate',
      'supplier', 'quantity', 'purchaseType', 'actualQuantity', 'actualAmount', 'returnReason',
      'details', 'inventoryLedger',
    ]),
    dateFields: Object.freeze(['createdAt', 'arrivalDate']),
    numberFields: Object.freeze(['purchaseType']),
  }),
  purchaseRequest: Object.freeze({
    fields: Object.freeze(['batchNo', 'product', 'size', 'quantity', 'supplier', 'detailId']),
    numberFields: Object.freeze(['quantity']),
  }),
  inventoryLedger: Object.freeze({
    fields: Object.freeze([
      'product', 'size', 'quantityChange', 'behavior', 'ledgerCreatedAt',
      'salesDetail', 'purchaseBatch', 'operator', 'stockKey',
    ]),
    dateFields: Object.freeze(['ledgerCreatedAt']),
    numberFields: Object.freeze(['quantityChange']),
  }),
  afterSalesLedger: Object.freeze({
    fields: Object.freeze([
      'requestId', 'afterSalesType', 'completedAt', 'salesEntry', 'originalDetail',
      'moneyAction', 'moneyRecord', 'newDetail', 'diffAmount', 'afterSalesBy', 'dataSource', 'remark',
    ]),
    dateFields: Object.freeze(['completedAt']),
    numberFields: Object.freeze(['diffAmount']),
  }),
  customerFunds: Object.freeze({
    fields: Object.freeze([
      'customer', 'contact', 'salesEntry', 'transactionId', 'source', 'occurredAt',
      'sTransaction', 'paymentStatus', 'originalAmount', 'openAmount', 'openingBalance',
      'settleStatus', 'settledAt', 'businessType', 'purchaseContent',
    ]),
    dateFields: Object.freeze(['occurredAt', 'settledAt']),
    numberFields: Object.freeze(['originalAmount', 'openAmount', 'openingBalance']),
  }),
  accessory: Object.freeze({
    fields: Object.freeze(['name', 'enteredBy', 'price', 'cost', 'isGift', 'stockQuantity']),
    numberFields: Object.freeze(['price', 'cost', 'stockQuantity']),
  }),
  accessoryPurchaseDetail: Object.freeze({
    fields: Object.freeze(['detailId', 'batchNo', 'supplier', 'accessory', 'specification', 'acceptanceStatus', 'quantity']),
  }),
  giftRecord: Object.freeze({ fields: Object.freeze(['gift', 'quantity', 'salesEntry']), numberFields: Object.freeze(['quantity']) }),
  // 2026-12-16：销售分析「其中包括配品销售」改读配品销售表（按 payment 关联到收款明细）
  accessorySale: Object.freeze({ fields: Object.freeze(['amount', 'payment']), numberFields: Object.freeze(['amount']) }),
});

const MIRROR_TABLE_KEYS = Object.freeze(Object.keys(MIRROR_TABLES));

// 用户可见文案（新增硬编码中文守卫要求进配置）。
const MIRROR_TEXTS = Object.freeze({
  notReady: '本地镜像未就绪（{table}）：{reason}，请稍后重试',
});

const mirrorTableOf = (tableKey) => MIRROR_TABLES[String(tableKey || '')] || null;

module.exports = { MIRROR_TABLES, MIRROR_TABLE_KEYS, MIRROR_TEXTS, mirrorTableOf };