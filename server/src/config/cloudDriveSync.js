'use strict';

/**
 * 「同步到云盘」统一登记表（2026-12-15）。
 *
 * 这个文件是**云盘同步任务**的统一入口：哪张表、哪个附件字段、勾哪一列、去哪个目标、
 * 由哪个后台按钮补漏，全在这里登记。各业务 service 仍拥有自己的命名/重试细节，
 * 但「有哪些同步任务、按钮要不要带上」只读这一份。
 */
const CLOUD_DRIVE_SYNC = Object.freeze({
  sources: Object.freeze([
    Object.freeze({
      key: 'product', label: '货品样例图', kind: 'sampleImage',
      attachmentField: 'sampleImage', syncedField: 'sampleImageSynced',
      triggers: Object.freeze(['record_added']), backfill: true,
    }),
    Object.freeze({
      key: 'accessory', label: '配品样例图', kind: 'sampleImage',
      attachmentField: 'sampleImage', syncedField: 'sampleImageSynced',
      triggers: Object.freeze(['record_added']), backfill: true,
    }),
    Object.freeze({
      key: 'purchaseOrderBatch', label: '供应单据', kind: 'supplyDocument',
      attachmentFields: Object.freeze(['myDocuments', 'counterpartyDocuments']), syncedField: 'documentSync',
      behaviors: Object.freeze(['inbound', 'return']), backfill: true,
    }),
  ]),
});

module.exports = { CLOUD_DRIVE_SYNC };
