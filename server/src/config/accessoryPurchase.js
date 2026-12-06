'use strict';

/** 配品采购明细（供应主表下面的行）。与鞋类采购明细同层，只是字段不同。 */
const ACCESSORY_PURCHASE_DETAIL_TABLE_ID = process.env.FEISHU_V1_ACCESSORY_PURCHASE_DETAIL_TABLE_ID || '';

const ACCESSORY_PURCHASE_TABLES = Object.freeze({
  accessoryPurchaseDetail: Object.freeze({
    tableName: '配品采购明细',
    tableId: ACCESSORY_PURCHASE_DETAIL_TABLE_ID,
    fields: Object.freeze({
      detailId: '采购明细ID',
      batchNo: '报货批次号',
      supplier: '供应商',
      accessory: '配品名称',
      specification: '规格说明',
      acceptanceStatus: '验收情况',
      quantity: '数量说明',
    }),
    readOnlyFields: Object.freeze({
      supplierName: Object.freeze({ name: '供应商', type: 20, uiType: 'Formula', writable: false }),
    }),
  }),
});

module.exports = { ACCESSORY_PURCHASE_TABLES };
