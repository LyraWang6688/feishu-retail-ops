'use strict';

/**
 * 「打印请求 → 飞书『标签打印』表」的写入器 —— **一个打印任务一行**。
 *
 * 2026-11-20 口径：
 *   · 每次**新建打印任务**都新增一行，只写「打印货号 + 来源」；
 *   · 不查历史、不合并、不累加「申请次数」；补打也是新任务 ⇒ 同样新增一行；
 *   · 队列复用（防连点）不重复写；批量打印表单不参与（表单记录本身就是请求）；
 *   · 「打印日」由飞书默认值填，代码不写；
 *   · 写失败只记日志，绝不抛错/阻塞打印。
 *
 * 写入底座 2026-12-21 抽到 printRequestLogService.js（凭证打印的纸/电子请求记录也用它）。
 */
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { LABEL_PRINT_REQUEST_LOG } = require('../config/labelPrintRequestLog');
const { relation } = require('./v1ReferenceResolver');
const { personPatch } = require('./personFieldService');
const { logInfo, logWarn } = require('../utils/logger');
const { createPrintRequestLogService } = require('./printRequestLogService');

const createLabelPrintRequestLogService = ({ gateway, config = LABEL_PRINT_REQUEST_LOG, logger = { logInfo, logWarn } } = {}) => {
  const log = {
    warn: typeof logger.logWarn === 'function' ? logger.logWarn : logWarn,
  };
  const prepare = (job) => {
    if (job.source === config.formSource) return { result: { ok: true, skipped: true, reason: 'form_has_own_record' } };

    const table = V1_BITABLE_SCHEMA.tables[config.tableKey];
    if (!table || !table.tableId) {
      log.warn('label_print.request_log.skipped', {
        job_id: job.job_id, reason: 'table_not_configured', table_key: config.tableKey,
      });
      return { result: { ok: false, skipped: true, reason: 'table_not_configured' } };
    }
    const productField = table.fields?.[config.fields.product];
    const sourceField = table.fields?.[config.fields.source];
    if (!productField || !sourceField) {
      log.warn('label_print.request_log.skipped', {
        job_id: job.job_id,
        reason: 'field_mapping_missing',
        product_field: Boolean(productField),
        source_field: Boolean(sourceField),
      });
      return { result: { ok: false, skipped: true, reason: 'field_mapping_missing' } };
    }

    const productRecordId = String(job.request?.recordId || '').trim();
    if (!productRecordId) {
      log.warn('label_print.request_log.skipped', { job_id: job.job_id, reason: 'missing_product_record_id' });
      return { result: { ok: false, skipped: true, reason: 'missing_product_record_id' } };
    }
    const sourceLabel = config.sourceLabels[job.source];
    if (!sourceLabel) {
      log.warn('label_print.request_log.skipped', {
        job_id: job.job_id, reason: 'unknown_source', source: job.source || '',
      });
      return { result: { ok: false, skipped: true, reason: 'unknown_source' } };
    }

    const printedByPatch = personPatch({
      tableKey: config.tableKey,
      fieldKey: 'printedBy',
      operatorOpenId: job.requested_by,
    });
    return {
      values: {
        [config.fields.product]: relation(productRecordId),
        [config.fields.source]: sourceLabel,
        ...printedByPatch,
      },
      log: { source: job.source, source_label: sourceLabel, product_record_id: productRecordId },
    };
  };
  return createPrintRequestLogService({
    gateway,
    logger,
    config: { ...config, prepare },
  });
};

module.exports = { createLabelPrintRequestLogService };
