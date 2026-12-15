'use strict';

/**
 * 费用流水（2026-12-15 生产表；只写验收快递费，不接销售资金页）。
 * 字段与生产真表对齐；费用日、支付方式、备注、关联销售不写。
 */
const EXPENSE_LEDGER_TABLE = Object.freeze({
  tableName: '费用流水',
  tableId: process.env.FEISHU_V1_EXPENSE_LEDGER_TABLE_ID,
  fields: Object.freeze({
    feeDate: '费用日',
    type: '费用类型',
    salesEntry: '关联销售',
    note: '备注',
    amount: '金额',
    paymentMethod: '支付方式',
    purchaseBatch: '关联采购',
    operator: '录入人',
  }),
});

// 费用类型表“快递费”这一行的 record_id（2026-12-15 只读核实）。
const EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID = 'reczz28ie2fnkvHB';

module.exports = { EXPENSE_LEDGER_TABLE, EXPRESS_FEE_EXPENSE_TYPE_RECORD_ID };
