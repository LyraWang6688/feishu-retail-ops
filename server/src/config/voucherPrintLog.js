'use strict';

/**
 * 「销售凭证打印 → 飞书『凭证打印』表」的配置（唯一真源）。
 *
 * · 一次新建请求 = 一行：纸质打印入队成功记一次；电子单据生成成功记一次。
 * · 只写介质（纸质/电子）打印单号（销售主表关联）+ 打印者；
 *   「打印日」由飞书 auto_fill 自动生成，代码不写。
 * · best-effort：写失败只 warn，不阻塞打印/电子单据返回。
 */
const { readFlag } = require('./envValue');

const VOUCHER_PRINT_LOG = Object.freeze({
  enabled: readFlag(process.env, 'VOUCHER_PRINT_LOG_ENABLED', true),
  tableKey: 'voucherPrintLog',
  fields: Object.freeze({ salesEntry: 'salesEntry', printedBy: 'printedBy', medium: 'medium' }),
  mediums: Object.freeze({ paper: '纸质', electronic: '电子' }),
  events: Object.freeze({
    created: 'voucher_print.request_log.created',
    skipped: 'voucher_print.request_log.skipped',
    failed: 'voucher_print.request_log.failed',
    dispatchFailed: 'voucher_print.request_log.dispatch_failed',
  }),
});

module.exports = { VOUCHER_PRINT_LOG };
