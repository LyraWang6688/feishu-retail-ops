'use strict';

/**
 * 验收完成后：生成验收单 → 追加我方单据 → 发原采购话题 → 同步云盘。
 *
 * ⚠️ 本 service 不写库存、不改验收事实；只在 finish 成功之后做单据副作用。
 * 失败由调用方告警，不回滚已经完成的入库。
 */
const LAYOUT = require('../config/acceptanceDocumentImageLayout');
const { renderAcceptanceDocumentPng } = require('./acceptanceDocumentImageService');
const { logWarn } = require('../utils/logger');

const formatAcceptedAt = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
};

const createAcceptanceDocumentService = ({
  purchaseWebhooks,
  supplyDocumentSync,
  render = renderAcceptanceDocumentPng,
  now = () => new Date(),
  config = LAYOUT,
} = {}) => {
  if (!purchaseWebhooks) throw new Error('acceptanceDocumentService requires purchaseWebhooks');

  const deliver = async ({
    batchNo = '', batchRecordId = '', taskId = '', task = null, supplierName = '', operatorOpenId = '', operatorName = '', correlation = {},
  } = {}) => {
    const wantedNo = String(batchNo || task?.batch_no || '').trim();
    if (!wantedNo) return { ok: false, reason: 'no_batch_no' };
    const rows = Array.isArray(task?.plan) ? task.plan : [];
    if (!rows.length) return { ok: false, reason: 'no_plan_rows' };
    const png = await render({
      batchNo: wantedNo,
      supplierName,
      acceptedAt: formatAcceptedAt(task?.accepted_at || now().toISOString()),
      rows,
    });
    if (!Buffer.isBuffer(png) || !png.length) return { ok: false, reason: 'empty_image' };

    // 先追加我方单据；但**写附件失败不能挡住群聊提醒** ——
    // 验收事实已经完成，验收单图也已经生成，群里的回执比“附件列有没有写回”更重要。
    let written = null;
    let attachmentError = '';
    try {
      written = await purchaseWebhooks.writeSupplierImageAttachment({
        taskId, supplierName, png, batchNo: wantedNo,
        fileNameSuffix: config.fileNameSuffix, correlation,
      });
      if (!written || (!written.written && !written.skipped)) {
        attachmentError = written?.reason || 'document_not_written';
      }
    } catch (error) {
      attachmentError = String(error?.message || error).slice(0, 300);
    }
    // 2026-12-14：验收单也写进该批次的工作台通知（追加，保留原采购单图）。
    if ((written?.written || written?.skipped) && process.env.NODE_ENV !== 'test') {
      try {
        // eslint-disable-next-line global-require
        const { getSharedWorkbenchNotificationService } = require('./workbenchNotificationService');
        // eslint-disable-next-line global-require
        const { WORKBENCH_NOTIFICATIONS } = require('../config/workbenchNotifications');
        const inbox = getSharedWorkbenchNotificationService();
        const documentName = String(written?.file_name || (supplierName + '-' + config.fileNameSuffix + '.png'));
        const appended = inbox.appendBatchImage({
          batchNo: wantedNo,
          name: documentName,
          buffer: png,
          note: WORKBENCH_NOTIFICATIONS.imageTitles.acceptedNote,
          // 谁验收的就发给谁：验收完成后这条通知从原录单人转给本次验收人。
          toOpenId: String(operatorOpenId || '').trim(),
          toName: String(operatorName || '').trim(),
        });
        // 原来的采购申请通知可能已被手动清掉 / 不存在：不能静默丢掉验收单，新建一条验收完成通知。
        if (!appended && typeof inbox.upsertBatchImages === 'function') {
          const fallbackImages = [{ name: documentName, buffer: png }];
          inbox.upsertBatchImages({
            batchNo: wantedNo,
            images: fallbackImages,
            title: WORKBENCH_NOTIFICATIONS.imageTitles.acceptanceComplete,
            text: wantedNo,
            note: WORKBENCH_NOTIFICATIONS.imageTitles.acceptedNote,
            toOpenId: String(operatorOpenId || '').trim(),
            toName: String(operatorName || '').trim(),
          });
        }
      } catch (_) { /* 通知追加失败不影响验收单写入 */ }
    }
    if (attachmentError) {
      logWarn('purchase.acceptance_document.attachment_failed', {
        batch_no: wantedNo, reason: attachmentError, task_id: taskId,
      });
    }

    // 群消息已删除：验收单只写「我方单据」+ 同步云盘，不再发原群话题。
    const sent = false;
    let sendError = '';

    let sync = null;
    let syncError = '';
    if (supplyDocumentSync && typeof supplyDocumentSync.syncBatch === 'function') {
      try {
        sync = await supplyDocumentSync.syncBatch({
          batchNo: wantedNo, batchRecordId, supplierName,
        });
      } catch (error) {
        syncError = String(error?.message || error).slice(0, 300);
      }
    }
    if (sendError) {
      logWarn('purchase.acceptance_document.group_send_failed', {
        batch_no: wantedNo, error: sendError,
      });
    }
    if (syncError) {
      logWarn('purchase.acceptance_document.sync_failed', {
        batch_no: wantedNo, error: syncError,
      });
    }
    return {
      ok: true, written, attachmentWritten: Boolean(written?.written || written?.skipped), sent, sync,
      ...(attachmentError ? { attachmentError } : {}),
      ...(sendError ? { sendError } : {}),
      ...(syncError ? { syncError } : {}),
    };
  };

  /** 验收后台入口：取 task / 供应商名后执行；任何异常只告警，不回滚验收。 */
  const deliverForTask = async ({ requestId = '', batchNo = '', batchRecordId = '', taskId = '', operatorName = '', correlation = {} } = {}) => {
    try {
      const task = taskId && purchaseWebhooks.store?.get
        ? await purchaseWebhooks.store.get(taskId).catch(() => null) : null;
      const supplierName = task?.supplier_record_id && typeof purchaseWebhooks.resolveSupplierName === 'function'
        ? await purchaseWebhooks.resolveSupplierName(task.supplier_record_id).catch(() => '') : '';
      const result = await deliver({
        batchNo, batchRecordId, taskId, task, supplierName,
        operatorOpenId: String(task?.operator_open_id || task?.accepted_by_open_id || '').trim(),
        operatorName: String(operatorName || task?.operator_name || '').trim(),
        correlation,
      });
      if (!result.ok) {
        logWarn('purchase.acceptance_document.sync_skipped', {
          request_id: requestId, batch_no: batchNo, reason: result.reason || 'not_ready',
        });
      }
      return result;
    } catch (error) {
      logWarn('purchase.acceptance_document.failed', {
        request_id: requestId, batch_no: batchNo, error: String(error?.message || error).slice(0, 200),
      });
      return { ok: false, reason: 'failed' };
    }
  };

  return { deliver, deliverForTask };
};

module.exports = { createAcceptanceDocumentService, formatAcceptedAt };
