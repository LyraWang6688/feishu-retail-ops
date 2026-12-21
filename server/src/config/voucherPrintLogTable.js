'use strict';

/**
 * 「凭证打印」表字段映射（2026-12-21 业务负责人新建的独立表）。
 * 记录一次销售凭证打印/电子单据生成请求：一行 = 一次请求。
 * 「打印日」是飞书 auto_fill DateTime，代码不写，只登记为只读字段。
 */
const VOUCHER_PRINT_LOG_TABLE = Object.freeze({
  fields: Object.freeze({
    salesEntry: '打印单号',
    printedBy: '打印者',
    medium: '媒介',
  }),
  readOnlyFields: Object.freeze({
    printedAt: Object.freeze({ name: '打印日', type: 5, uiType: 'DateTime', writable: false }),
  }),
});

module.exports = { VOUCHER_PRINT_LOG_TABLE };
