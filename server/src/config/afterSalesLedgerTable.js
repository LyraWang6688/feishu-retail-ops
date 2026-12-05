'use strict';

/**
 * 「售后流水」表字段配置（2026-12-05）。
 * 表由业务负责人新建；字段名/类型已用生产 Base 只读核对。
 * 单独成文件：v1BitableSchema 已到 800 行上限，按 customerFunds 的同一形状拆出来。
 */
const AFTER_SALES_LEDGER_TABLE = Object.freeze({
  fields: Object.freeze({
    requestId: '请求ID',
    afterSalesType: '售后类型',
    completedAt: '售后完成日',
    salesEntry: '原销售主表',
    originalDetail: '原销售明细',
    moneyAction: '资金处理',
    moneyRecord: 'S交易明细',
    newDetail: '换货新明细',
    diffAmount: '差价金额',
    afterSalesBy: '售后人',
    dataSource: '数据来源',
    remark: '备注',
  }),
  readOnlyFields: Object.freeze({
    serialNo: Object.freeze({ name: '售后流水号', type: 1005, uiType: 'AutoNumber', writable: false }),
    originalSoldAt: Object.freeze({ name: '原成交日', type: 19, uiType: 'Lookup', writable: false }),
    originalAmount: Object.freeze({ name: '原成交金额', type: 19, uiType: 'Lookup', writable: false }),
    originalItemNo: Object.freeze({ name: '原货号', type: 19, uiType: 'Lookup', writable: false }),
    originalColor: Object.freeze({ name: '原颜色', type: 19, uiType: 'Lookup', writable: false }),
    originalSize: Object.freeze({ name: '原尺码', type: 19, uiType: 'Lookup', writable: false }),
    moneyAmount: Object.freeze({ name: 'S金额', type: 19, uiType: 'Lookup', writable: false }),
    moneyMethod: Object.freeze({ name: 'S方式', type: 19, uiType: 'Lookup', writable: false }),
    moneyStatus: Object.freeze({ name: 'S状态', type: 19, uiType: 'Lookup', writable: false }),
    moneyReceivedAt: Object.freeze({ name: 'S收付日', type: 19, uiType: 'Lookup', writable: false }),
    newItemNo: Object.freeze({ name: '新货号', type: 19, uiType: 'Lookup', writable: false }),
    newColor: Object.freeze({ name: '新颜色', type: 19, uiType: 'Lookup', writable: false }),
    newSize: Object.freeze({ name: '新尺码', type: 19, uiType: 'Lookup', writable: false }),
    newAmount: Object.freeze({ name: '新成交金额', type: 19, uiType: 'Lookup', writable: false }),
    recordCreatedAt: Object.freeze({ name: '创建时间', type: 1001, uiType: 'CreatedTime', writable: false }),
  }),
});

module.exports = { AFTER_SALES_LEDGER_TABLE };