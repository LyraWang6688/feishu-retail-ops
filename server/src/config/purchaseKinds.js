'use strict';

/**
 * 采购类型配置：鞋类 / 配品共用同一套采购主链路。
 * 代码只认这里的能力开关，不写 if (配品)。
 */
const PURCHASE_KINDS = Object.freeze({
  shoe: Object.freeze({
    id: 'shoe', label: '鞋类',
    detail: Object.freeze({ table: 'purchaseRequest', requiresSize: true, writesHeaderQuantity: true }),
    supplier: Object.freeze({ source: 'product', required: true }),
    inventory: Object.freeze({ enabled: true }),
    report: Object.freeze({
      writesHeaderQuantity: true, writesAmount: false, writesAcceptance: false,
      generatesDocument: true, documentKind: 'shoe-purchase', sendsGroup: true,
    }),
    acceptance: Object.freeze({
      mode: 'whole', writesHeaderAmount: true, writesArrivalDate: true,
      writesPTransaction: true, writesInventory: true,
      generatesDocument: true, documentKind: 'shoe-acceptance', sendsGroup: true,
    }),
  }),
  accessory: Object.freeze({
    id: 'accessory', label: '配品',
    detail: Object.freeze({
      table: 'accessoryPurchaseDetail', requiresSize: false, writesHeaderQuantity: false,
      specificationOptional: true,
    }),
    supplier: Object.freeze({ source: 'supplierFlag', flagField: 'accessorySupplier', required: true }),
    inventory: Object.freeze({ enabled: false }),
    report: Object.freeze({
      writesHeaderQuantity: false, writesAmount: false, writesAcceptance: false,
      generatesDocument: true, documentKind: 'accessory-purchase', sendsGroup: true,
    }),
    acceptance: Object.freeze({
      mode: 'line', writesHeaderAmountOn: 'all-lines-accepted', writesArrivalDate: true,
      writesPTransaction: true, writesInventory: false,
      generatesDocument: true, documentKind: 'accessory-acceptance', sendsGroup: true,
    }),
  }),
});

const PURCHASE_KIND_TEXTS = Object.freeze({
  unauthorized: '请先登录',
  genericFailed: '配品采购出错了',
  supplierRequired: '配品供应商必须选「配品供应商」',
  linesRequired: '至少填一条配品行',
  accessoryRequired: '配品名称必须选择',
  quantityRequired: '配品数量说明必须填写',
  reportLabel: '配品采购单',
  batchNotFound: '没有找到这张配品采购单',
  notAccessory: '这张单不是配品采购单',
  detailNotFound: '没有找到这条配品行',
  amountRequired: '最后一条验收完成时必须填货单金额',
  expressFeeInvalid: '快递费只收整数（可以留空）',
  supplierRecordMissing: '配品供应商在供应商管理里找不到',
  // 2026-12-10：验收完成要写「行为=入库」，行为表缺这一条就当场失败（不静默）。
  inboundBehaviorMissing: '行为管理缺少「入库」行为，配品验收无法完成',
});

const purchaseKindOf = (value) => {
  const key = String(value || '').trim();
  return PURCHASE_KINDS[key] || null;
};

const purchaseKindByLabel = (label) => {
  const text = String(label || '').trim();
  return Object.values(PURCHASE_KINDS).find((kind) => kind.label === text) || null;
};

module.exports = { PURCHASE_KINDS, PURCHASE_KIND_TEXTS, purchaseKindOf, purchaseKindByLabel };
