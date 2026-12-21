'use strict';

/**
 * 「销售凭证打印 → 飞书『凭证打印』表」的写入器（一个新建请求一行）。
 *
 * · 纸质打印：队列新建 voucher 任务时写一行（媒介=纸质）；
 * · 电子单据：/api/workbench/sales-voucher/electronic 生成成功时写一行（媒介=电子）；
 * · 只写「打印单号 + 打印者 + 媒介」；「打印日」是飞书 auto_fill，不写；
 * · best-effort：写失败只 warn，不阻塞/回滚打印或电子单据返回。
 */
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { VOUCHER_PRINT_LOG } = require('../config/voucherPrintLog');
const { relation } = require('./v1ReferenceResolver');
const { personPatch } = require('./personFieldService');
const { logInfo, logWarn } = require('../utils/logger');
const { createPrintRequestLogService } = require('./printRequestLogService');

const createVoucherPrintLogService = ({ gateway, config = VOUCHER_PRINT_LOG, logger = { logInfo, logWarn } } = {}) => {
  const log = {
    warn: typeof logger.logWarn === 'function' ? logger.logWarn : logWarn,
  };
  const skip = (job, reason, extra = {}) => {
    log.warn('voucher_print.request_log.skipped', { job_id: job?.job_id, reason, ...extra });
    return { result: { ok: false, skipped: true, reason } };
  };

  const prepare = (job) => {
    const table = V1_BITABLE_SCHEMA.tables[config.tableKey];
    if (!table || !table.tableId) return skip(job, 'table_not_configured', { table_key: config.tableKey });
    const salesEntryField = table.fields?.[config.fields.salesEntry];
    const printedByField = table.fields?.[config.fields.printedBy];
    const mediumField = table.fields?.[config.fields.medium];
    if (!salesEntryField || !printedByField || !mediumField) {
      return skip(job, 'field_mapping_missing', {
        sales_entry_field: Boolean(salesEntryField),
        printed_by_field: Boolean(printedByField),
        medium_field: Boolean(mediumField),
      });
    }

    const salesEntryRecordId = String(job.request?.recordId || '').trim();
    if (!salesEntryRecordId) return skip(job, 'missing_sales_entry_record_id');
    const medium = String(job.medium || config.mediums.paper).trim();
    if (!Object.values(config.mediums).includes(medium)) return skip(job, 'unknown_medium', { medium });

    const printedByPatch = personPatch({
      tableKey: config.tableKey,
      fieldKey: 'printedBy',
      operatorOpenId: job.requested_by,
    });
    return {
      values: {
        [config.fields.salesEntry]: relation(salesEntryRecordId),
        ...printedByPatch,
        [config.fields.medium]: medium,
      },
      log: { sales_entry_record_id: salesEntryRecordId, medium },
    };
  };

  const service = createPrintRequestLogService({
    gateway,
    logger,
    config: { ...config, prepare },
  });

  /** 电子单据：/electronic 成功生成 PNG/PDF 后记一行（媒介=电子）。 */
  const recordElectronic = ({ requestId, salesEntryRecordId, operatorOpenId } = {}) => service.record({
    job_id: String(requestId || '').trim() || ('voucher_electronic:' + String(salesEntryRecordId || '') + ':' + Date.now()),
    request: { mode: 'electronic', recordId: salesEntryRecordId },
    requested_by: operatorOpenId || '',
    medium: config.mediums.electronic,
  });

  return { record: service.record, recordElectronic };
};

module.exports = { createVoucherPrintLogService };
