'use strict';

/**
 * 「同步到云盘」统一登记表（2026-12-15；2026-12-16 收口为运行期唯一来源）。
 *
 * 每条来源只声明：哪张表、哪些附件字段、勾哪一列、去哪个目标、谁处理、哪些动作触发。
 *   · 事件分发：routes/larkEvents.js → services/cloudDriveSyncDispatcher.js
 *   · 「同步云盘」补漏：routes/workbench/dataConfig.js → sampleImageBackfillService
 *   · 校验：test/cloudDriveSyncUnified.test.js
 *
 * 目标（folder / overwrite / owner）在 config/driveSync.js，这里只写 destination 的 key。
 * 命名、重试等业务细节仍在各业务 config / service（策略）里。
 */
const CLOUD_DRIVE_SYNC = Object.freeze({
  sources: Object.freeze([
    Object.freeze({
      key: 'product',
      label: '货品样例图',
      handler: 'sampleImageDrive',
      attachmentFields: Object.freeze(['sampleImage']),
      syncedField: 'sampleImageSynced',
      destination: 'sampleImages',
      triggers: Object.freeze(['record_added']),
      backfill: true,
      events: Object.freeze({
        dispatchFailed: 'product.sample_image.drive.dispatch_failed',
        notWired: 'product.sample_image.drive.not_wired',
      }),
    }),
    Object.freeze({
      key: 'accessory',
      label: '配品样例图',
      handler: 'accessorySampleImageDrive',
      attachmentFields: Object.freeze(['sampleImage']),
      syncedField: 'sampleImageSynced',
      destination: 'accessorySampleImages',
      triggers: Object.freeze(['record_added']),
      backfill: true,
      events: Object.freeze({
        dispatchFailed: 'accessory.sample_image.drive.dispatch_failed',
        notWired: 'accessory.sample_image.drive.not_wired',
      }),
    }),
    Object.freeze({
      key: 'purchaseOrderBatch',
      label: '供应单据',
      handler: 'supplyDocumentSync',
      // schema 语义键（v1BitableSchema.tables.purchaseOrderBatch.fields）
      attachmentFields: Object.freeze(['document', 'counterpartyDocument']),
      syncedField: 'documentSync',
      destination: 'supplyDocuments',
      triggers: Object.freeze([]), // 无表事件；由验收 / 退货业务动作调 syncRecord
      backfill: true,
    }),
  ]),
});

/** 按表 key 取登记项（唯一查找入口）。 */
const sourceOf = (key) => CLOUD_DRIVE_SYNC.sources.find((source) => source.key === key) || null;

module.exports = { CLOUD_DRIVE_SYNC, sourceOf };
