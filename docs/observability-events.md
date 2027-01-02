# 观测事件目录（自动生成）

> ⚠️ 本文件由 `server/scripts/observability-events.mjs` 生成，**不要手改**。
> 新增/改名日志事件后跑：`cd server && pnpm run observability:events`。

共 **625** 个事件。按前缀分组：

## accessory

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `accessory.purchase.accepted` | 1 | src/services/accessoryPurchaseService.js |
| `accessory.purchase.document.attach_failed` | 1 | src/services/accessoryPurchaseDocumentService.js |
| `accessory.purchase.document.render_failed` | 1 | src/services/accessoryPurchaseDocumentService.js |
| `accessory.purchase.reported` | 1 | src/services/accessoryPurchaseService.js |
| `accessory.sample_image.drive.dispatch_failed` | 1 | src/config/cloudDriveSync.js |
| `accessory.sample_image.drive.failed` | 2 | src/services/accessorySampleImageDriveService.js |
| `accessory.sample_image.drive.name_exists` | 1 | src/services/accessorySampleImageDriveService.js |
| `accessory.sample_image.drive.not_wired` | 1 | src/config/cloudDriveSync.js |
| `accessory.sample_image.drive.skipped` | 1 | src/services/accessorySampleImageDriveService.js |
| `accessory.sample_image.drive.synced` | 1 | src/services/accessorySampleImageDriveService.js |

## async_job

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `async_job.cleanup.failed` | 2 | src/app.js<br>src/services/asyncJobRuntime.js |
| `async_job.mirror.failed` | 1 | src/services/afterSalesAsyncService.js |
| `async_job.recover.interval_failed` | 1 | src/services/asyncJobRuntime.js |
| `async_job.recover.reaped` | 1 | src/services/asyncJobRecovery.js |
| `async_job.recover.running_orphaned` | 1 | src/config/alerts.js |
| `async_job.recover.running_reaped` | 2 | src/config/alerts.js<br>src/services/asyncJobRecovery.js |
| `async_job.start.done` | 1 | src/services/asyncJobRuntime.js |
| `async_job.start.failed` | 2 | src/app.js<br>src/services/asyncJobRuntime.js |
| `async_job.stop.failed` | 1 | src/services/asyncJobRuntime.js |

## attendance

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `attendance.clock.any` | 1 | src/config/permissions.js |
| `attendance.clock.self` | 1 | src/config/permissions.js |
| `attendance.read.all` | 1 | src/config/permissions.js |
| `attendance.read.self` | 1 | src/config/permissions.js |

## bitable

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `bitable.field.update_failed` | 1 | src/services/v1BitableGateway.js |
| `bitable.field.updated` | 1 | src/services/v1BitableGateway.js |
| `bitable.record.batch_create_failed` | 2 | src/config/alerts.js<br>src/config/batchWriteTelemetry.js |
| `bitable.record.batch_created` | 2 | src/config/alerts.js<br>src/config/batchWriteTelemetry.js |
| `bitable.record.batch_delete_failed` | 2 | src/config/alerts.js<br>src/config/batchWriteTelemetry.js |
| `bitable.record.batch_deleted` | 2 | src/config/alerts.js<br>src/config/batchWriteTelemetry.js |
| `bitable.record.batch_read` | 1 | src/services/v1Gateway/readRecords.js |
| `bitable.record.batch_started` | 1 | src/utils/batchWriteTelemetry.js |
| `bitable.record.batch_update_failed` | 2 | src/config/alerts.js<br>src/config/batchWriteTelemetry.js |
| `bitable.record.batch_updated` | 2 | src/config/alerts.js<br>src/config/batchWriteTelemetry.js |
| `bitable.record.batch_write_mismatch` | 5 | src/config/alerts.js<br>src/services/v1BitableGateway.js |
| `bitable.record.create_failed` | 2 | src/config/alerts.js<br>src/services/v1BitableGateway.js |
| `bitable.record.created` | 1 | src/services/v1BitableGateway.js |
| `bitable.record.update_failed` | 2 | src/config/alerts.js<br>src/services/v1BitableGateway.js |
| `bitable.record.updated` | 1 | src/services/v1BitableGateway.js |

## cleanup

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `cleanup.ttl.completed` | 1 | src/utils/uploadCleanup.js |
| `cleanup.ttl.failed` | 1 | src/utils/uploadCleanup.js |
| `cleanup.ttl.started` | 1 | src/utils/uploadCleanup.js |
| `cleanup.unlink_failed` | 1 | src/utils/uploadCleanup.js |

## client

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `client.resource.failed` | 1 | src/utils/uiTapReport.js |

## cloud_drive_sync

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `cloud_drive_sync.dispatch_failed` | 1 | src/routes/larkEvents.js |

## config_cache

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `config_cache.warm.done` | 1 | src/services/configCacheWarmup.js |
| `config_cache.warm.failed` | 1 | src/services/configCacheWarmup.js |
| `config_cache.warm.skipped` | 1 | src/app.js |

## douyin

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `douyin.laike.request.failed` | 5 | src/services/douyin/laikeClient.js |
| `douyin.laike.token.failed` | 1 | src/services/douyin/laikeClient.js |
| `douyin.voucher_catalog.compared` | 1 | src/services/douyin/voucherCatalogSync.js |
| `douyin.voucher_catalog.skipped` | 1 | src/services/douyin/voucherCatalogSync.js |
| `douyin.voucher_catalog.triggered` | 1 | src/routes/workbench/douyin.js |
| `douyin.voucher_catalog.write_failed` | 1 | src/services/douyin/voucherCatalogSync.js |
| `douyin.voucher_catalog.written` | 1 | src/services/douyin/voucherCatalogSync.js |

## feishu

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `feishu.app.both_exhausted` | 1 | src/services/feishuAppRouter.js |
| `feishu.app.quota_error` | 1 | src/services/feishuAppRouter.js |
| `feishu.app.recovered` | 1 | src/services/feishuAppRouter.js |
| `feishu.app.switched` | 1 | src/services/feishuAppRouter.js |
| `feishu.read.retry` | 1 | src/services/gatewayReadRetry.js |
| `feishu.write.applied` | 1 | src/services/feishuWriteScheduler.js |
| `feishu.write.failed` | 1 | src/services/feishuWriteScheduler.js |
| `feishu.write.retry` | 1 | src/services/feishuWriteScheduler.js |

## group

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `group.scan.viewed` | 1 | src/routes/groupScanPage.js |

## hm

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `hm.bamamei.online` | 1 | src/config/larkJsapi.js |

## http

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `http.request.completed` | 1 | src/app.js |
| `http.unhandled_error` | 1 | src/app.js |

## idempotency

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `idempotency.batch_create_failed` | 1 | src/infrastructure/idempotencyKey.js |
| `idempotency.reconcile_read_failed` | 1 | src/infrastructure/idempotencyKey.js |
| `idempotency.reconciled_after_unknown` | 1 | src/infrastructure/idempotencyKey.js |
| `idempotency.reused` | 3 | src/infrastructure/idempotencyKey.js<br>src/services/inventory/purchaseBatch.js |
| `idempotency.unknown_outcome` | 1 | src/infrastructure/idempotencyKey.js |

## inventory

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `inventory.adjustment.pairs.applied` | 1 | src/services/inventoryPairAdjustmentService.js |
| `inventory.adjustment.pairs.mirror_refresh_failed` | 1 | src/services/inventoryPairAdjustmentService.js |
| `inventory.adjustment.pairs.state_applied` | 1 | src/services/inventoryPairAdjustmentService.js |
| `inventory.change.applied` | 4 | src/services/inventory/executeOperation.js<br>src/services/inventory/purchaseBatch.js<br>src/services/inventory/purchaseReturnBatch.js<br>…等 4 个文件 |
| `inventory.change.failed` | 1 | src/config/alerts.js |
| `inventory.cost.read` | 2 | src/config/permissions.js<br>src/config/scanPage.js |
| `inventory.print.intent.failed` | 1 | src/services/inventoryPrintIntentService.js |
| `inventory.print.intent.item_failed` | 1 | src/services/inventoryPrintIntentService.js |
| `inventory.print.intent.missing_product` | 1 | src/services/inventoryPrintIntentService.js |
| `inventory.print.intent.queued` | 1 | src/services/inventoryPrintIntentService.js |
| `inventory.print.intent.recover_failed` | 1 | src/services/inventoryPrintIntentRuntime.js |
| `inventory.print.intent.recovered` | 1 | src/services/inventoryPrintIntentRuntime.js |
| `inventory.print.intent.request_failed` | 1 | src/routes/workbenchInventoryAdjustment.js |
| `inventory.sample_candidates.failed` | 2 | src/services/inventory/executeOperation.js<br>src/services/inventory/saleBatch.js |
| `inventory.sample.promoted` | 1 | src/services/samplePromotionService.js |
| `inventory.sample.promotion_failed` | 4 | src/services/afterSalesExchangeService.js<br>src/services/salesAsyncWorker.js |
| `inventory.sample.promotion_skipped` | 3 | src/services/salesAsyncWorker.js<br>src/services/samplePromotionService.js |
| `inventory.season.inherit_failed` | 3 | src/services/inventory/seasonInheritance.js |
| `inventory.season.scan.applied` | 1 | src/services/seasonAdjustmentService.js |

## label

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `label.print.enqueue` | 1 | src/config/timing.js |
| `label.print.sizes_overflow` | 1 | src/services/labelPrintArtifactService.js |
| `label.print.sizes_shrunk` | 1 | src/services/labelPrintArtifactService.js |
| `label.print.vertical_overflow` | 1 | src/services/labelPrintArtifactService.js |

## label_print

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `label_print.canvas.fitting_equals_no_rotation` | 1 | src/services/labelPrintQueueRuntime.js |
| `label_print.canvas.portrait_prerequisite` | 1 | src/services/labelPrintQueueRuntime.js |
| `label_print.cleanup.done` | 1 | src/services/labelPrintQueueService.js |
| `label_print.cleanup.failed` | 1 | src/services/labelPrintQueueService.js |
| `label_print.device.ack.failed` | 1 | src/routes/labelPrintDevice.js |
| `label_print.device.artifact.failed` | 1 | src/routes/labelPrintDevice.js |
| `label_print.device.heartbeat_failed` | 1 | src/routes/labelPrintDevice.js |
| `label_print.device.next.failed` | 1 | src/routes/labelPrintDevice.js |
| `label_print.device.pending.failed` | 1 | src/routes/labelPrintDevice.js |
| `label_print.device.rejected` | 1 | src/routes/labelPrintDevice.js |
| `label_print.device.reprint.failed` | 1 | src/routes/labelPrintDevice.js |
| `label_print.device.status.failed` | 1 | src/routes/labelPrintDevice.js |
| `label_print.device.token_missing` | 2 | src/routes/labelPrintDevice.js<br>src/services/labelPrintQueueRuntime.js |
| `label_print.form.dispatch_failed` | 1 | src/routes/larkEvents.js |
| `label_print.form.duplicate_skipped` | 1 | src/services/labelPrintFormIntakeService.js |
| `label_print.form.ignored` | 1 | src/services/labelPrintFormIntakeService.js |
| `label_print.form.item` | 1 | src/services/labelPrintFormIntakeService.js |
| `label_print.form.not_wired` | 1 | src/routes/larkEvents.js |
| `label_print.form.notify_failed` | 1 | src/services/labelPrintFormIntakeService.js |
| `label_print.form.processed` | 1 | src/services/labelPrintFormIntakeService.js |
| `label_print.form.received` | 1 | src/services/labelPrintFormIntakeService.js |
| `label_print.form.record_failed` | 1 | src/services/labelPrintFormIntakeService.js |
| `label_print.form.retry` | 2 | src/services/labelPrintFormIntakeService.js |
| `label_print.form.skipped_source` | 1 | src/services/labelPrintFormIntakeService.js |
| `label_print.job.claimed` | 1 | src/services/labelPrintQueueService.js |
| `label_print.job.done` | 1 | src/services/labelPrintQueueService.js |
| `label_print.job.enqueued` | 1 | src/services/labelPrintQueueService.js |
| `label_print.job.failed` | 2 | src/config/alerts.js<br>src/services/labelPrintQueueService.js |
| `label_print.job.late_failure_ignored` | 1 | src/services/labelPrintQueueService.js |
| `label_print.job.pending_listed` | 1 | src/services/labelPrintQueueService.js |
| `label_print.job.reprinted` | 1 | src/services/labelPrintQueueService.js |
| `label_print.job.reused` | 2 | src/services/labelPrintQueueService.js |
| `label_print.queue.ready` | 1 | src/services/labelPrintQueueRuntime.js |
| `label_print.request_log.created` | 1 | src/config/labelPrintRequestLog.js |
| `label_print.request_log.dispatch_failed` | 1 | src/services/labelPrintQueueService.js |
| `label_print.request_log.failed` | 1 | src/config/labelPrintRequestLog.js |
| `label_print.request_log.skipped` | 4 | src/services/labelPrintRequestLogService.js |
| `label_print.scan.report` | 1 | src/routes/workbench/labels.js |
| `label_print.stream.backlog_failed` | 1 | src/routes/labelPrintDevice.js |
| `label_print.stream.connected` | 1 | src/routes/labelPrintDevice.js |
| `label_print.stream.disconnected` | 1 | src/routes/labelPrintDevice.js |
| `label_print.subscriber.failed` | 1 | src/services/labelPrintQueueService.js |

## lark

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `lark.bitable.record_changed` | 1 | src/routes/larkEvents.js |
| `lark.bitable.record_changed.base_unconfigured` | 1 | src/routes/larkEvents.js |
| `lark.event.challenge` | 1 | src/routes/larkEvents.js |
| `lark.event.challenge_rejected` | 1 | src/routes/larkEvents.js |
| `lark.event.encrypt_key_missing` | 1 | src/routes/larkEvents.js |
| `lark.event.received` | 1 | src/routes/larkEvents.js |
| `lark.group.message.disabled` | 1 | src/services/larkMvpService.js |
| `lark.heartbeat.file_unreadable` | 1 | src/infrastructure/larkEventHeartbeat.js |
| `lark.heartbeat.write_failed` | 1 | src/infrastructure/larkEventHeartbeat.js |
| `lark.mvp.event.failed` | 1 | src/routes/larkEvents.js |
| `lark.mvp.health.checked` | 1 | src/routes/larkEvents.js |
| `lark.private_chat.disabled` | 1 | src/services/larkMvpService.js |
| `lark.private_chat.notice_failed` | 1 | src/services/larkMvpService.js |
| `lark.sales.detail.trade_type.resolve_failed` | 1 | src/services/salesOrderService.js |
| `lark.sales.group_buy_vouchers.list_failed` | 1 | src/services/larkMvpService.js |
| `lark.sales.live_inventory.loaded` | 1 | src/services/larkMvpService.js |
| `lark.sales.product_index.completeness_field_unreadable` | 1 | src/services/larkMvpService.js |
| `lark.sales.product_index.loaded` | 1 | src/services/larkMvpService.js |
| `lark.sales.product_info.gaps` | 1 | src/services/larkMvpService.js |
| `lark.sales.product_info.resolve_failed` | 1 | src/services/larkMvpService.js |
| `lark.sales.product_missing.blocked` | 1 | src/config/salesProductRegistration.js |
| `lark.sales.product_missing.guard_disabled` | 1 | src/config/salesProductRegistration.js |
| `lark.sales.product_missing.undetermined` | 1 | src/config/salesProductRegistration.js |
| `lark.sales.trade_type.resolve_failed` | 1 | src/services/larkMvpService.js |
| `lark.sdk.error` | 1 | src/utils/larkLogger.js |
| `lark.sdk.info` | 1 | src/utils/larkLogger.js |
| `lark.sdk.warn` | 1 | src/utils/larkLogger.js |

## live_inventory

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `live_inventory.mirror_refresh.completed` | 1 | src/services/mirror/liveInventoryMirrorPending.js |
| `live_inventory.mirror_refresh.pending_queued` | 1 | src/services/mirror/liveInventoryRefresh.js |
| `live_inventory.mirror_refresh.queue_failed` | 1 | src/services/mirror/liveInventoryRefresh.js |
| `live_inventory.mirror_refresh.read_retry_failed` | 1 | src/services/mirror/liveInventoryMirrorPending.js |
| `live_inventory.mirror_refresh.run_failed` | 8 | src/services/afterSalesExchangeService.js<br>src/services/afterSalesReturnService.js<br>src/services/mirror/liveInventoryMirrorPending.js<br>…等 6 个文件 |
| `live_inventory.mirror_refresh.still_pending` | 1 | src/services/mirror/liveInventoryMirrorPending.js |

## log

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `log.event.unregistered.cache_hit` | 1 | src/utils/logger.js |
| `log.event.unregistered.cache_miss` | 1 | src/utils/logger.js |

## mirror

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `mirror.config.stale_used` | 1 | src/services/mirror/configRead.js |
| `mirror.fallback` | 1 | src/services/v1Gateway/mirrorRead.js |
| `mirror.flush.failed` | 1 | src/services/mirror/mirrorStore.js |
| `mirror.formula_sync.unsettled` | 1 | src/services/mirror/productLiveInventoryRefresh.js |
| `mirror.full_sync.completed` | 1 | src/services/mirror/sync.js |
| `mirror.full_sync.failed` | 2 | src/services/mirror/scheduler.js<br>src/services/mirror/sync.js |
| `mirror.load.failed` | 2 | src/services/mirror/index.js<br>src/services/mirror/mirrorStore.js |
| `mirror.sync.applied` | 1 | src/services/mirror/sync.js |
| `mirror.sync.dependents_refreshed` | 1 | src/services/mirror/productLiveInventoryRefresh.js |
| `mirror.sync.failed` | 3 | src/routes/larkEvents.js<br>src/services/mirror/sync.js |
| `mirror.sync.not_wired` | 1 | src/routes/larkEvents.js |

## page_read

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `page_read.retry` | 1 | src/services/pageReadPolicy.js |

## perf

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `perf.request.completed` | 2 | src/config/alerts.js<br>src/utils/requestTiming.js |

## person_stamp

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `person_stamp.label_print.failed` | 1 | src/routes/larkEvents.js |
| `person_stamp.product.failed` | 1 | src/routes/larkEvents.js |
| `person_stamp.skipped` | 1 | src/services/recordPersonStampService.js |

## print_prompt

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `print_prompt.acceptance.failed` | 1 | src/routes/printPrompt.js |
| `print_prompt.acceptance.request_failed` | 1 | src/routes/printPrompt.js |
| `print_prompt.sale.intent_error` | 1 | src/routes/printPrompt.js |
| `print_prompt.sale.intent_failed` | 1 | src/routes/printPrompt.js |

## process

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `process.shutdown.done` | 1 | src/services/processLifecycle.js |
| `process.shutdown.drain_failed` | 1 | src/services/processLifecycle.js |
| `process.shutdown.start` | 1 | src/services/processLifecycle.js |
| `process.uncaught_exception` | 1 | src/services/processLifecycle.js |
| `process.unhandled_rejection` | 1 | src/services/processLifecycle.js |

## procurement

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `procurement.delete.deleted` | 1 | src/config/procurementPage.js |
| `procurement.delete.failed` | 1 | src/config/procurementPage.js |
| `procurement.delete.inbound_guard_unavailable` | 1 | src/services/procurementDeleteService.js |
| `procurement.delete.rejected` | 1 | src/config/procurementPage.js |
| `procurement.delete.requested` | 1 | src/config/procurementPage.js |
| `procurement.delete.snapshot_failed` | 1 | src/services/procurementDeleteService.js |
| `procurement.page.fulfillment_status_unknown` | 1 | src/config/procurementPage.js |
| `procurement.page.manual_product_loaded` | 1 | src/config/procurementPage.js |
| `procurement.page.new_products_loaded` | 1 | src/config/procurementPage.js |
| `procurement.page.replenish_loaded` | 1 | src/config/procurementPage.js |
| `procurement.page.submit_accepted` | 1 | src/config/procurementPage.js |
| `procurement.page.submit_rejected` | 1 | src/config/procurementPage.js |
| `procurement.page.write_task_ready` | 1 | src/config/procurementPage.js |

## product

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `product.delist.after_return_ws.failed` | 1 | src/services/returnWorkspaceSupport.js |
| `product.delist.after_return_ws.unavailable` | 1 | src/services/returnWorkspaceSupport.js |
| `product.delisted.archive_failed` | 1 | src/services/productDelistService.js |
| `product.delisted.soft_deleted` | 1 | src/services/productDelistService.js |
| `product.sample_image.drive.backfill.done` | 1 | src/services/sampleImageBackfillService.js |
| `product.sample_image.drive.backfill.failed` | 2 | src/services/sampleImageBackfillService.js |
| `product.sample_image.drive.backfill.retry` | 1 | src/services/sampleImageBackfillService.js |
| `product.sample_image.drive.backfill.started` | 1 | src/services/sampleImageBackfillService.js |
| `product.sample_image.drive.backfill.status_job_failed` | 1 | src/services/sampleImageBackfillService.js |
| `product.sample_image.drive.dispatch_failed` | 1 | src/config/cloudDriveSync.js |
| `product.sample_image.drive.failed` | 2 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.name_exists` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.not_wired` | 1 | src/config/cloudDriveSync.js |
| `product.sample_image.drive.number_missing` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.number_pending` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.owner_transferred` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.partial` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.skipped` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.started` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.synced` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.truncated` | 1 | src/services/sampleImageDriveService.js |
| `product.sample_image.drive.uploaded` | 1 | src/services/sampleImageDriveService.js |
| `product.tag_qr.batch_failed` | 1 | src/services/tagQrCodeService.js |
| `product.tag_qr.dispatch_failed` | 1 | src/routes/larkEvents.js |
| `product.tag_qr.failed` | 4 | src/services/tagQrCodeService.js |
| `product.tag_qr.not_wired` | 1 | src/routes/larkEvents.js |
| `product.tag_qr.overwriting` | 1 | src/services/tagQrCodeService.js |
| `product.tag_qr.record_failed` | 1 | src/services/tagQrCodeService.js |
| `product.tag_qr.retry` | 2 | src/services/tagQrCodeService.js |
| `product.tag_qr.skipped_existing` | 1 | src/services/tagQrCodeService.js |
| `product.tag_qr.written` | 1 | src/services/tagQrCodeService.js |

## product_search

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `product_search.snapshot.refresh_failed` | 1 | src/services/productSearchSnapshot.js |
| `product_search.snapshot.refreshed` | 1 | src/services/productSearchSnapshot.js |
| `product_search.snapshot.warm.done` | 1 | src/app.js |
| `product_search.snapshot.warm.skipped` | 1 | src/app.js |

## purchase

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `purchase.acceptance_document.attachment_failed` | 1 | src/services/acceptanceDocumentService.js |
| `purchase.acceptance_document.failed` | 1 | src/services/acceptanceDocumentService.js |
| `purchase.acceptance_document.group_send_failed` | 1 | src/services/acceptanceDocumentService.js |
| `purchase.acceptance_document.sync_failed` | 1 | src/services/acceptanceDocumentService.js |
| `purchase.acceptance_document.sync_skipped` | 1 | src/services/acceptanceDocumentService.js |
| `purchase.acceptance.sample_state_failed` | 1 | src/services/purchaseAcceptanceSampleService.js |
| `purchase.arrival.accept` | 1 | src/config/timing.js |
| `purchase.arrival.acceptance.skipped` | 1 | src/services/purchase/arrival.js |
| `purchase.arrival.inventory_applied.persist_failed` | 1 | src/services/purchase/arrival.js |
| `purchase.arrival.posted` | 1 | src/services/purchase/arrival.js |
| `purchase.arrival.reconcile.amount_missing` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.batch_arrival_failed` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.batch_arrival_skipped` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.confirm_duplicate` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.confirm_failed` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.failure_notice` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.posted` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.success_notice` | 2 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.workbench_already_posted` | 2 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.workbench_plan_failed` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.workbench_rows_unavailable` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.arrival.reconcile.zero_actual_skipped` | 1 | src/services/purchaseArrivalConversationService.js |
| `purchase.batch_no.collision` | 1 | src/services/purchaseBatchNoGenerator.js |
| `purchase.batch_no.generated` | 1 | src/services/purchaseBatchNoGenerator.js |
| `purchase.batch.acceptance.no_record` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.acceptance.nothing_to_write` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.acceptance.written` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.arrived.invalid_date` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.arrived.no_record` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.arrived.written` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.counterparty_document.no_record` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.counterparty_document.read_failed` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.counterparty_document.written` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.document.exists` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.document.no_record` | 2 | src/services/purchase/documentImages.js<br>src/services/purchaseOrderBatchService.js |
| `purchase.batch.find_by_filter_failed` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.order_amount.no_record` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.order_amount.not_a_number` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.order_amount.update_failed` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.batch.order_amount.written` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.payment_transaction.created` | 1 | src/config/purchaseTransaction.js |
| `purchase.payment_transaction.failed` | 1 | src/config/purchaseTransaction.js |
| `purchase.payment_transaction.skipped` | 1 | src/config/purchaseTransaction.js |
| `purchase.payment.read` | 1 | src/config/permissions.js |
| `purchase.pending.behavior_unavailable` | 1 | src/services/purchasePendingBatchService.js |
| `purchase.request.created` | 1 | src/services/purchaseWebhookService.js |
| `purchase.request.image.attachment_exists` | 2 | src/services/purchase/documentImages.js |
| `purchase.request.image.attachment_write_failed` | 2 | src/services/purchase/documentImages.js |
| `purchase.request.image.attachment_written` | 2 | src/services/purchase/documentImages.js |
| `purchase.request.image.delivery_failed` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.delivery_persist_failed` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.group_sent` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.no_batch_no` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.notification_failed` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.operator_missing` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.prepare_failed` | 2 | src/services/purchase/documentImages.js<br>src/services/purchase/preparedImages.js |
| `purchase.request.image.prepared` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.send_failed` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.skipped` | 1 | src/services/purchase/documentImages.js |
| `purchase.request.image.thread_root_missing` | 1 | src/services/purchase/documentImages.js |
| `purchase.return.batch.movement_written` | 1 | src/services/purchaseOrderBatchService.js |
| `purchase.return.batch.record_ensured` | 2 | src/services/purchaseOrderBatchService.js |

## push

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `push.transient_retry.exhausted` | 2 | src/config/pushRetry.js |
| `push.transient_retry.skipped` | 2 | src/config/pushRetry.js |
| `push.transient_retry.waiting` | 2 | src/config/pushRetry.js |

## query_snapshot

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `query_snapshot.stale_used` | 1 | src/services/queryResultCache.js |

## salary

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `salary.read.all` | 1 | src/config/permissions.js |
| `salary.read.self` | 1 | src/config/permissions.js |

## sales

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `sales.accessory_sale.skipped` | 1 | src/services/salesOrderService.js |
| `sales.accessory_sale.written` | 1 | src/services/salesOrderService.js |
| `sales.correction.any` | 2 | src/config/permissions.js<br>src/config/salesCorrection.js |
| `sales.correction.applied` | 1 | src/services/salesCorrectionService.js |
| `sales.correction.failed` | 1 | src/services/salesCorrectionService.js |
| `sales.correction.self` | 2 | src/config/permissions.js<br>src/config/salesCorrection.js |
| `sales.delivery.completed` | 1 | src/services/salesDeliveryService.js |
| `sales.delivery.inventory_batch_fallback` | 1 | src/services/salesDeliveryService.js |
| `sales.delivery.line.failed` | 1 | src/services/salesDeliveryService.js |
| `sales.delivery.rows.appended` | 1 | src/services/salesDeliveryRowAppender.js |
| `sales.delivery.rows.failed` | 1 | src/services/salesDeliveryService.js |
| `sales.delivery.rows.marker_failed` | 1 | src/services/salesDeliveryRowAppender.js |
| `sales.delivery.rows.skipped_existing` | 1 | src/services/salesDeliveryRowAppender.js |
| `sales.detail_id.skipped` | 1 | src/services/salesOrderService.js |
| `sales.entry.total_amount.skipped` | 2 | src/services/sales/oneShotWrite.js<br>src/services/salesOrderService.js |
| `sales.entry.total_amount.written` | 2 | src/services/sales/oneShotWrite.js<br>src/services/salesOrderService.js |
| `sales.gift_record.skipped` | 2 | src/services/giftRecordService.js |
| `sales.gift_record.skipped_existing` | 1 | src/services/giftRecordService.js |
| `sales.gift_record.write_failed` | 2 | src/services/salesAsyncWorker.js |
| `sales.gift_record.written` | 1 | src/services/giftRecordService.js |
| `sales.inventory.applied` | 1 | src/services/salesDeliveryService.js |
| `sales.order_no.collision` | 1 | src/services/salesEntryService.js |
| `sales.order_no.generated` | 1 | src/services/salesEntryService.js |
| `sales.payment.rows.failed` | 1 | src/services/salesDeliveryPaymentService.js |
| `sales.pending_deal_push.purchase_supplier_index_failed` | 1 | src/services/purchasePendingBatchService.js |
| `sales.read.retry` | 1 | src/services/salesReadRetry.js |
| `sales.status.write_failed` | 2 | src/services/salesStatusWriter.js |
| `sales.status.written` | 1 | src/services/salesStatusWriter.js |
| `sales.voucher.attachment.failed` | 1 | src/services/salesVoucherAttachmentService.js |
| `sales.voucher.attachment.written` | 1 | src/services/salesVoucherAttachmentService.js |

## sales_detail

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `sales_detail.stock_mirror_refresh.completed` | 1 | src/services/mirror/salesDetailStockPending.js |
| `sales_detail.stock_mirror_refresh.pending_queued` | 1 | src/services/mirror/salesDetailStockPending.js |
| `sales_detail.stock_mirror_refresh.run_failed` | 3 | src/services/mirror/liveInventoryRefresh.js<br>src/services/mirror/salesDetailStockPending.js |
| `sales_detail.stock_mirror_refresh.still_pending` | 1 | src/services/mirror/salesDetailStockPending.js |

## sales_order_no

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `sales_order_no.warm.done` | 1 | src/app.js |
| `sales_order_no.warm.skipped` | 1 | src/app.js |

## scan

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `scan.accept.duplicate` | 1 | src/config/scanWrite.js |
| `scan.accept.failed` | 1 | src/config/scanWrite.js |
| `scan.accept.finished` | 1 | src/config/scanWrite.js |
| `scan.accept.finishing` | 1 | src/config/scanWrite.js |
| `scan.accept.line_added` | 1 | src/config/scanWrite.js |
| `scan.accept.not_in_batch` | 1 | src/config/scanWrite.js |
| `scan.accept.pending_batches_failed` | 1 | src/services/scanArrivalService.js |
| `scan.accept.pending_cache.invalidate_failed` | 2 | src/services/purchase/arrival.js<br>src/services/scanArrivalService.js |
| `scan.accept.reused` | 1 | src/config/scanWrite.js |
| `scan.accept.rows_set` | 1 | src/config/scanWrite.js |
| `scan.accept.started` | 1 | src/config/scanWrite.js |
| `scan.accept.timing` | 1 | src/config/scanWrite.js |
| `scan.data.filter_fallback` | 1 | src/config/scanPage.js |
| `scan.data.filtered_empty` | 1 | src/config/scanPage.js |
| `scan.data.limit_exceeded` | 1 | src/config/scanPage.js |
| `scan.delist.snapshot_missing` | 1 | src/routes/scanPage/handlers/salesSubmit.js |
| `scan.inventory.cost.read_failed` | 1 | src/routes/scanPage/pages.js |
| `scan.launch` | 1 | src/utils/uiTapReport.js |
| `scan.lookup.timing` | 1 | src/config/scanPage.js |
| `scan.page.bad_number` | 1 | src/config/scanPage.js |
| `scan.page.cache_hit` | 1 | src/config/scanPage.js |
| `scan.page.cache_miss` | 1 | src/config/scanPage.js |
| `scan.page.failed` | 1 | src/config/scanPage.js |
| `scan.page.login_redirect` | 1 | src/config/scanAuthRedirect.js |
| `scan.page.not_found` | 1 | src/config/scanPage.js |
| `scan.page.record_delisted` | 1 | src/config/scanPageDelisted.js |
| `scan.page.record_fallback` | 1 | src/config/scanPage.js |
| `scan.page.record_lookup_failed` | 1 | src/config/scanPage.js |
| `scan.page.record_missing` | 1 | src/config/scanPage.js |
| `scan.page.record_viewed` | 1 | src/config/scanPage.js |
| `scan.page.rendered` | 1 | src/config/scanPage.js |
| `scan.page.viewed` | 1 | src/config/scanPage.js |
| `scan.payment_step.reset_failed` | 1 | src/config/scanPage.js |
| `scan.payment_step.reset_on_scan` | 1 | src/config/scanPage.js |
| `scan.product_performance.read_failed` | 2 | src/routes/groupScanPage.js<br>src/routes/scanPage/pages.js |
| `scan.purchase_return.batch_movement_failed` | 1 | src/services/purchaseReturnService.js |
| `scan.purchase_return.mark_failed.write_failed` | 1 | src/services/workbenchReturnWorkspaceService.js |
| `scan.purchase.background_failed` | 3 | src/config/alerts.js<br>src/config/scanWrite.js |
| `scan.purchase.background_mark_failed` | 3 | src/config/alerts.js<br>src/config/scanWrite.js |
| `scan.purchase.background.timing` | 2 | src/config/alerts.js<br>src/config/scanWrite.js |
| `scan.realm_scan.report` | 1 | src/routes/scanPage/public.js |
| `scan.realm_scan.signature_failed` | 1 | src/routes/scanPage/public.js |
| `scan.realm_scan.signature_ok` | 1 | src/routes/scanPage/public.js |
| `scan.sale.amount_mismatch` | 1 | src/config/scanWrite.js |
| `scan.sale.async.done` | 1 | src/services/salesAsyncWorker.js |
| `scan.sale.async.enqueue_failed` | 4 | src/config/alerts.js<br>src/services/salesAsyncWorker.js<br>src/services/scanWrite/saleAsyncSubmit.js |
| `scan.sale.async.enqueued` | 1 | src/services/scanWrite/saleAsyncSubmit.js |
| `scan.sale.async.failed` | 4 | src/config/alerts.js<br>src/services/salesAsyncWorker.js |
| `scan.sale.async.invalid_payload` | 1 | src/services/scanWrite/saleAsyncSubmit.js |
| `scan.sale.async.print_intent_flush_failed` | 1 | src/services/salesAsyncWorker.js |
| `scan.sale.async.queue_failed` | 1 | src/services/salesAsyncWorker.js |
| `scan.sale.async.queued` | 1 | src/services/salesAsyncWorker.js |
| `scan.sale.async.start_failed` | 3 | src/config/alerts.js<br>src/services/salesAsyncRuntime.js |
| `scan.sale.background_done` | 1 | src/config/scanWrite.js |
| `scan.sale.background_failed` | 3 | src/config/alerts.js<br>src/config/scanWrite.js |
| `scan.sale.background_queued` | 1 | src/config/scanWrite.js |
| `scan.sale.delist_selection` | 1 | src/services/scanWrite/saleAsyncSubmit.js |
| `scan.sale.draft_cleared` | 1 | src/config/scanWrite.js |
| `scan.sale.interrupted_cleared` | 1 | src/config/scanWrite.js |
| `scan.sale.interrupted_detected` | 2 | src/config/scanWrite.js<br>src/services/scanSessionService.js |
| `scan.sale.line_added` | 1 | src/config/scanWrite.js |
| `scan.sale.order_no.allocate_failed` | 2 | src/config/alerts.js |
| `scan.sale.partial_failed` | 1 | src/config/scanWrite.js |
| `scan.sale.payment` | 1 | src/config/timing.js |
| `scan.sale.payment_methods_unreadable` | 2 | src/config/voucherPayment.js<br>src/routes/scanPage/setup.js |
| `scan.sale.reused` | 1 | src/config/scanWrite.js |
| `scan.sale.stock_failed` | 1 | src/config/scanWrite.js |
| `scan.sale.submit` | 1 | src/config/timing.js |
| `scan.sale.submitted` | 1 | src/config/scanWrite.js |
| `scan.sale.submitting` | 1 | src/config/scanWrite.js |
| `scan.sale.timing` | 2 | src/config/alerts.js<br>src/config/scanWrite.js |
| `scan.sales_draft.open_failed` | 1 | src/routes/scanPage/pages.js |
| `scan.session.expired` | 1 | src/config/scanWrite.js |
| `scan.session.stale_draft_dropped` | 1 | src/services/scanSessionService.js |
| `scan.session.started` | 1 | src/config/scanWrite.js |
| `scan.size_consistency.mismatch` | 1 | src/config/scanPage.js |
| `scan.size.unresolved` | 1 | src/config/scanPage.js |
| `scan.sizes.scope_unavailable` | 1 | src/config/scanPage.js |
| `scan.snapshot.invalidated` | 1 | src/config/scanPage.js |
| `scan.snapshot.miss` | 1 | src/config/scanPage.js |
| `scan.snapshot.refresh_failed` | 1 | src/config/scanPage.js |
| `scan.snapshot.refreshed` | 1 | src/config/scanPage.js |
| `scan.state.unexpected` | 1 | src/config/scanPage.js |
| `scan.write.action_inferred` | 1 | src/routes/scanPage/actionRoutes.js |
| `scan.write.disabled` | 1 | src/config/scanWrite.js |
| `scan.write.failed` | 2 | src/config/alerts.js<br>src/config/scanWrite.js |
| `scan.write.jump_gate_blocked` | 1 | src/routes/scanPage/handlers/salesSubmit.js |
| `scan.write.line_amount_required` | 1 | src/routes/scanPage/handlers/salesSubmit.js |
| `scan.write.payment_amount_required` | 1 | src/config/scanWrite.js |
| `scan.write.settlement_blocked` | 1 | src/routes/scanPage/handlers/payment.js |
| `scan.write.unknown_action` | 1 | src/config/scanWrite.js |
| `scan.write.voucher_blocked` | 1 | src/routes/scanPage/handlers/payment.js |
| `scan.write.voucher_catalog_unreadable` | 1 | src/config/voucherPayment.js |
| `scan.write.voucher_method_unmapped` | 1 | src/config/voucherPayment.js |
| `scan.write.voucher_resolved` | 1 | src/routes/scanPage/handlers/payment.js |

## server

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `server.started` | 1 | src/app.js |

## stock

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `stock.delist.intent.done` | 1 | src/services/stockDelistIntentService.js |
| `stock.delist.intent.item_failed` | 2 | src/services/stockDelistIntentService.js |
| `stock.delist.intent.recover_failed` | 1 | src/services/stockDelistIntentRuntime.js |
| `stock.delist.intent.recovered` | 1 | src/services/stockDelistIntentRuntime.js |
| `stock.delist.intent.request_failed` | 2 | src/routes/workbenchInventoryAdjustment.js<br>src/services/scanWrite/saleAsyncSubmit.js |

## supplier

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `supplier.split.group_already_reported` | 1 | src/config/supplierSplit.js |
| `supplier.split.grouped` | 1 | src/config/supplierSplit.js |
| `supplier.split.multi_supplier_batch` | 1 | src/config/supplierSplit.js |

## supply

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `supply.document.sync.done` | 1 | src/services/supplyDocumentSyncService.js |
| `supply.document.sync.failed` | 3 | src/routes/workbench/purchase.js<br>src/services/purchaseReturnService.js<br>src/services/supplyDocumentSyncService.js |
| `supply.document.sync.file` | 1 | src/services/supplyDocumentSyncService.js |

## ui

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `ui.action` | 1 | src/utils/uiTapReport.js |
| `ui.page.view` | 1 | src/config/funnel.js |
| `ui.step.enter` | 1 | src/config/funnel.js |
| `ui.tap.repeated` | 1 | src/config/uiTap.js |
| `ui.tap.result` | 1 | src/config/uiTap.js |

## v1

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `v1.sale.goods_posted` | 1 | src/services/salesOrderService.js |
| `v1.sale.posted` | 2 | src/services/sales/oneShotWrite.js<br>src/services/salesOrderService.js |

## voucher

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `voucher.settlement.account_missing` | 1 | src/services/voucherSettlementService.js |
| `voucher.settlement.batch_done_failed` | 2 | src/services/voucherSettlementService.js |
| `voucher.settlement.batch_read_failed` | 1 | src/services/voucherSettlementBatches.js |
| `voucher.settlement.batch_save_failed` | 1 | src/services/voucherSettlementService.js |
| `voucher.settlement.disabled` | 1 | src/app.js |
| `voucher.settlement.done` | 1 | src/services/voucherSettlementService.js |
| `voucher.settlement.item_failed` | 1 | src/services/voucherSettlementService.js |
| `voucher.settlement.item_settled` | 1 | src/services/voucherSettlementService.js |
| `voucher.settlement.methods_unreadable` | 1 | src/services/voucherSettlementRules.js |
| `voucher.settlement.mismatch` | 1 | src/services/voucherSettlementService.js |
| `voucher.settlement.notified` | 1 | src/services/voucherSettlementService.js |
| `voucher.settlement.notify_failed` | 2 | src/services/voucherSettlementService.js |
| `voucher.settlement.page_limit_reached` | 1 | src/services/voucherSettlementPaging.js |
| `voucher.settlement.pagination_unknown` | 1 | src/services/voucherSettlementPaging.js |
| `voucher.settlement.platform_query_failed` | 1 | src/services/voucherSettlementService.js |
| `voucher.settlement.skipped` | 2 | src/services/voucherSettlementService.js |
| `voucher.settlement.started` | 1 | src/app.js |
| `voucher.settlement.tick` | 1 | src/app.js |
| `voucher.settlement.tick_failed` | 1 | src/app.js |
| `voucher.settlement.vouchers_unreadable` | 1 | src/services/voucherSettlementRules.js |

## voucher_print

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `voucher_print.request_log.created` | 1 | src/config/voucherPrintLog.js |
| `voucher_print.request_log.dispatch_failed` | 3 | src/config/voucherPrintLog.js<br>src/routes/salesVoucherPrint.js<br>src/services/labelPrintQueueService.js |
| `voucher_print.request_log.failed` | 1 | src/config/voucherPrintLog.js |
| `voucher_print.request_log.skipped` | 2 | src/config/voucherPrintLog.js<br>src/services/voucherPrintLogService.js |

## weather

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `weather.sync.done` | 1 | src/services/weatherService.js |
| `weather.sync.start_failed` | 1 | src/app.js |
| `weather.sync.started` | 1 | src/app.js |
| `weather.sync.tick_failed` | 1 | src/app.js |

## workbench

| 事件 | 次数 | 文件 |
| --- | --- | --- |
| `workbench.accessories.gift_options_failed` | 1 | src/services/giftAccessoryService.js |
| `workbench.accessories.gifts_failed` | 1 | src/routes/workbench/accessories.js |
| `workbench.accessories.list_failed` | 1 | src/routes/workbench/accessoryConfig.js |
| `workbench.accessories.options_failed` | 2 | src/routes/workbench/accessories.js<br>src/services/giftAccessoryService.js |
| `workbench.accessories.sample_image_failed` | 1 | src/routes/workbench/accessoryConfig.js |
| `workbench.accessories.sample_image_read_failed` | 1 | src/routes/workbench/accessoryConfig.js |
| `workbench.accessories.sample_image_uploaded` | 1 | src/routes/workbench/accessoryConfig.js |
| `workbench.accessories.write_submitted` | 1 | src/routes/workbench/accessoryConfig.js |
| `workbench.accessory_sales.create_failed` | 1 | src/routes/workbench/accessorySales.js |
| `workbench.accessory_sales.options_failed` | 1 | src/routes/workbench/accessorySales.js |
| `workbench.actor.matched_by_name` | 1 | src/services/authorizationService.js |
| `workbench.async_job.viewed` | 1 | src/routes/workbench/asyncJobs.js |
| `workbench.auth.failed` | 1 | src/routes/feishuWebAuth.js |
| `workbench.auth.provider_error` | 1 | src/routes/feishuWebAuth.js |
| `workbench.auth.success` | 1 | src/routes/feishuWebAuth.js |
| `workbench.customer_funds.list.failed` | 1 | src/routes/workbench/customerFunds.js |
| `workbench.customer_funds.sync.completed` | 1 | src/services/customerFundsSyncService.js |
| `workbench.customer_funds.sync.dispatch_failed` | 1 | src/routes/larkEvents.js |
| `workbench.customer_funds.sync.not_wired` | 1 | src/routes/larkEvents.js |
| `workbench.customer_funds.update.failed` | 1 | src/routes/workbench/customerFunds.js |
| `workbench.data_config.sample_image_sync.start_failed` | 1 | src/routes/workbench/dataConfig.js |
| `workbench.data_config.sample_image_sync.status_failed` | 1 | src/routes/workbench/dataConfig.js |
| `workbench.douyin.voucher_catalog_sync.failed` | 1 | src/routes/workbench/douyin.js |
| `workbench.inventory.categories_failed.cache_hit` | 1 | src/controllers/workbenchController.js |
| `workbench.inventory.categories_failed.cache_miss` | 1 | src/controllers/workbenchController.js |
| `workbench.inventory.filtered_read_failed` | 1 | src/services/v1WorkbenchService.js |
| `workbench.inventory.ledger_failed.cache_hit` | 1 | src/controllers/workbenchController.js |
| `workbench.inventory.ledger_failed.cache_miss` | 1 | src/controllers/workbenchController.js |
| `workbench.inventory.ledger_filter_fallback` | 1 | src/services/v1WorkbenchService.js |
| `workbench.inventory.overview_failed.cache_hit` | 1 | src/controllers/workbenchController.js |
| `workbench.inventory.overview_failed.cache_miss` | 1 | src/controllers/workbenchController.js |
| `workbench.inventory.overview_filter_fallback` | 1 | src/services/inventoryAnalysisService.js |
| `workbench.inventory.overview_snapshot_fallback` | 1 | src/services/inventoryAnalysisService.js |
| `workbench.inventory.query_failed.cache_hit` | 1 | src/controllers/workbenchController.js |
| `workbench.inventory.query_failed.cache_miss` | 1 | src/controllers/workbenchController.js |
| `workbench.label_print.scan.rejected` | 1 | src/routes/labelPrintQueue.js |
| `workbench.labels.cache_hit` | 1 | src/services/labelPrintService.js |
| `workbench.labels.cache_miss` | 1 | src/services/labelPrintService.js |
| `workbench.labels.group_resolved` | 1 | src/services/labelGroupPrintService.js |
| `workbench.labels.listed` | 1 | src/services/labelPrintService.js |
| `workbench.labels.missing_price` | 1 | src/services/labelPrintService.js |
| `workbench.labels.missing_qr_record_id` | 1 | src/services/labelPrintService.js |
| `workbench.labels.read_retry` | 1 | src/services/labelPrintService.js |
| `workbench.labels.record_fast_read` | 1 | src/services/labelPrintService.js |
| `workbench.labels.record_read_failed` | 1 | src/services/labelPrintService.js |
| `workbench.labels.record_resolved` | 1 | src/services/labelPrintService.js |
| `workbench.labels.skipped_records` | 1 | src/services/labelPrintService.js |
| `workbench.lark.jsapi_signature.error` | 1 | src/routes/workbench.js |
| `workbench.lark.jsapi_signature.failed` | 1 | src/routes/workbench.js |
| `workbench.lark.jsapi_signature.ok` | 1 | src/routes/workbench.js |
| `workbench.orders.after_sales.completed` | 2 | src/services/afterSalesAsyncService.js<br>src/services/afterSalesReturnService.js |
| `workbench.orders.after_sales.exchange.completed` | 1 | src/services/afterSalesExchangeService.js |
| `workbench.orders.after_sales.exchange.total_missing` | 1 | src/services/afterSalesExchangeService.js |
| `workbench.orders.after_sales.failed` | 6 | src/routes/workbenchOrderActions.js<br>src/services/afterSalesAsyncService.js |
| `workbench.orders.after_sales.return.total_missing` | 1 | src/services/afterSalesReturnService.js |
| `workbench.procurement_draft.get_failed` | 1 | src/routes/workbench/procurementDraft.js |
| `workbench.procurement_draft.loaded` | 1 | src/routes/workbench/procurementDraft.js |
| `workbench.procurement_draft.remove_failed` | 1 | src/routes/workbench/procurementDraft.js |
| `workbench.procurement_draft.save_failed` | 1 | src/routes/workbench/procurementDraft.js |
| `workbench.procurement_draft.save_suppressed` | 1 | src/routes/workbench/procurementDraft.js |
| `workbench.procurement_draft.saved` | 1 | src/routes/workbench/procurementDraft.js |
| `workbench.procurement_draft.version_rejected` | 1 | src/routes/workbench/procurementDraft.js |
| `workbench.procurement.delete.failed` | 1 | src/routes/workbench/procurementDelete.js |
| `workbench.procurement.manual_product.failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.procurement.modify.failed` | 1 | src/routes/workbench/procurementModify.js |
| `workbench.procurement.new_products.failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.procurement.replenish.failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.procurement.submit.failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.procurement.submitted.failed` | 2 | src/routes/workbench/procurementSubmitted.js |
| `workbench.product_features.add_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_features.delete_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_features.list_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_features.update_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_profile.completion_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_profile.delist_submit_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_profile.delisted_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_profile.incomplete_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_profile.product_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_profile.sample_image_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_profile.search_failed` | 1 | src/routes/workbench/products.js |
| `workbench.product_profile.search_filter_failed` | 2 | src/routes/workbench/products.js |
| `workbench.product_profile.search_snapshot_failed` | 1 | src/routes/workbench/products.js |
| `workbench.purchase.acceptance_chat_image.failed` | 2 | src/routes/workbench/acceptanceChatImages.js |
| `workbench.purchase.acceptance_chat_images.failed` | 2 | src/routes/workbench/acceptanceChatImages.js |
| `workbench.purchase.acceptance_doc.failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.purchase.arrival_accept.failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.purchase.arrival_accept.print_intent_flush_failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.purchase.arrival_detail.failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.purchase.requests.failed` | 1 | src/routes/purchaseQuery.js |
| `workbench.purchase.supplier_balances.failed` | 1 | src/routes/workbench/purchase.js |
| `workbench.salary.employees.failed` | 1 | src/routes/workbench/salary.js |
| `workbench.salary.list.failed` | 1 | src/routes/workbench/salary.js |
| `workbench.salary.preview.failed` | 1 | src/routes/workbench/salary.js |
| `workbench.salary.settlement.created` | 1 | src/routes/workbench/salary.js |
| `workbench.salary.settlement.failed` | 1 | src/routes/workbench/salary.js |
| `workbench.sales_drafts.list_failed` | 1 | src/routes/workbench/salesDrafts.js |
| `workbench.sales_drafts.save_failed` | 1 | src/routes/workbench/salesDrafts.js |
| `workbench.sales_voucher.electronic.failed` | 1 | src/routes/salesVoucherPrint.js |
| `workbench.sales_voucher.orders.failed` | 1 | src/routes/salesVoucherPrint.js |
| `workbench.sales_voucher.print.failed` | 1 | src/routes/salesVoucherPrint.js |
| `workbench.sales.after_sales.candidates.failed` | 3 | src/routes/workbenchOrderActions.js |
| `workbench.sales.after_sales.ledger_read_failed` | 1 | src/services/salesQueryService.js |
| `workbench.sales.correction.failed` | 1 | src/routes/workbench/salesCorrection.js |
| `workbench.sales.corrections.failed` | 1 | src/routes/workbench/salesCorrection.js |
| `workbench.sales.daily_cash.read_failed` | 1 | src/routes/workbench/sales.js |
| `workbench.sales.daily_cash.save_failed` | 1 | src/routes/workbench/sales.js |
| `workbench.sales.delivery.failed` | 3 | src/routes/workbenchSalesDelivery.js<br>src/services/salesDeliveryAsyncService.js |
| `workbench.sales.delivery.job_enqueued` | 1 | src/services/salesDeliveryAsyncService.js |
| `workbench.sales.delivery.job_finished` | 1 | src/services/salesDeliveryAsyncService.js |
| `workbench.sales.delivery.job_started` | 1 | src/services/salesDeliveryAsyncService.js |
| `workbench.sales.delivery.legacy_migration_failed` | 1 | src/services/salesDeliveryAsyncService.js |
| `workbench.sales.delivery.read_timing` | 1 | src/services/salesDeliveryReadService.js |
| `workbench.sales.orders.failed` | 1 | src/routes/workbenchSalesDelivery.js |
| `workbench.sales.orders.order_skipped` | 1 | src/services/salesFollowupService.js |
| `workbench.sales.orders.read_retry` | 1 | src/services/salesFollowupService.js |
| `workbench.sales.payment.failed` | 2 | src/routes/workbenchSalesDelivery.js<br>src/services/salesDeliveryPaymentService.js |
| `workbench.sales.query.failed` | 1 | src/routes/workbench/sales.js |
| `workbench.sales.query.filter_fallback` | 1 | src/services/salesDeliveryReadService.js |
| `workbench.sales.retained_deduction.completed` | 1 | src/services/retainedDeductionService.js |
| `workbench.sales.retained_deduction.submit_failed` | 1 | src/routes/workbenchSalesDelivery.js |
| `workbench.sales.size_groups.failed` | 1 | src/routes/workbench/salesCorrection.js |
| `workbench.size.unresolved` | 1 | src/services/v1WorkbenchService.js |
| `workbench.staff.attendance.create.failed` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.attendance.created` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.attendance.delete.failed` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.attendance.deleted` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.attendance.list.failed` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.attendance.not_working` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.attendance.not_working.failed` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.attendance.update.failed` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.attendance.updated` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.clock.in` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.clock.in.failed` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.list.failed` | 1 | src/routes/workbench/staff.js |
| `workbench.staff.prompt.failed` | 1 | src/routes/workbench/staff.js |
