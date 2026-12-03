'use strict';

const SALARY_API = Object.freeze({
  base: '/api/workbench/salary',
  employees: '/api/workbench/salary/employees',
  preview: '/api/workbench/salary/preview',
  settlements: '/api/workbench/salary/settlements',
});

const SALARY_TEXTS = Object.freeze({
  forbidden: '当前账号没有工资查看权限',
  badPeriod: '结算开始/结束日不对',
  staffMissing: '花名册里没有这个人员',
  staffInactive: '该人员已离职',
  alreadySettled: '这个员工这个结算周期已经结算过了',
  badDeduction: '扣除金额必须是非负数字',
  deductionTooLarge: '扣除金额不能大于应发金额',
  deductionNoteRequired: '有扣除金额时必须填写扣除说明',
});

module.exports = { SALARY_API, SALARY_TEXTS };
