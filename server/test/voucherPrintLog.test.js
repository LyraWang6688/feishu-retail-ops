'use strict';

/**
 * 「凭证打印」请求日志：纸质（队列新建任务）/ 电子（/electronic 生成成功）。
 * 字段：打印单号（销售主表关联）、打印者、媒介；打印日由飞书自动填。
 */
process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { VOUCHER_PRINT_LOG } = require('../src/config/voucherPrintLog');
const { createVoucherPrintLogService } = require('../src/services/voucherPrintLogService');

const silent = { logInfo() {}, logWarn() {} };
const TABLE = V1_BITABLE_SCHEMA.tables.voucherPrintLog;

const fakeGateway = () => {
  const calls = [];
  let next = 1;
  const gateway = {
    async create(tableKey, values) {
      calls.push({ tableKey, values });
      const recordId = 'rec_voucher_log_' + next;
      next += 1;
      return { recordId };
    },
    async listAll() { throw new Error('不应查询历史记录'); },
    async update() { throw new Error('不应更新历史记录'); },
  };
  return { gateway, calls };
};

test('VPL1 新表登记：表名/表ID + 打印单号/打印者/媒介映射', () => {
  assert.equal(TABLE.tableName, '凭证打印');
  assert.equal(TABLE.tableId, 'tbl_test_voucher_print_log');
  assert.equal(TABLE.fields.salesEntry, '打印单号');
  assert.equal(TABLE.fields.printedBy, '打印者');
  assert.equal(TABLE.fields.medium, '媒介');
  assert.equal(TABLE.readOnlyFields.printedAt.name, '打印日');
});

test('VPL2 纸质打印请求：关联销售主表 recordId、打印者 requested_by、媒介=纸质，不写打印日', async () => {
  const { gateway, calls } = fakeGateway();
  const service = createVoucherPrintLogService({ gateway, logger: silent });
  const result = await service.record({
    job_id: 'job_1', request: { mode: 'voucher', recordId: 'rec_entry' }, requested_by: 'ou_printer',
  });
  assert.equal(result.ok, true);
  assert.equal(result.action, 'created');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tableKey, 'voucherPrintLog');
  assert.deepEqual(calls[0].values[VOUCHER_PRINT_LOG.fields.salesEntry], ['rec_entry']);
  assert.deepEqual(calls[0].values[VOUCHER_PRINT_LOG.fields.printedBy], [{ id: 'ou_printer' }]);
  assert.equal(calls[0].values[VOUCHER_PRINT_LOG.fields.medium], '纸质');
  assert.equal('printedAt' in calls[0].values, false, '打印日由飞书自动填，不写');
  assert.equal(Object.keys(calls[0].values).length, 3);
});

test('VPL3 电子单据成功：同一 writer 记一行 媒介=电子；每次生成都一行、不查历史', async () => {
  const { gateway, calls } = fakeGateway();
  const service = createVoucherPrintLogService({ gateway, logger: silent });
  const one = await service.recordElectronic({
    requestId: 'req_e_1', salesEntryRecordId: 'rec_entry', operatorOpenId: 'ou_printer',
  });
  const two = await service.recordElectronic({
    requestId: 'req_e_2', salesEntryRecordId: 'rec_entry', operatorOpenId: 'ou_printer',
  });
  assert.equal(one.action, 'created');
  assert.equal(two.action, 'created');
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.values[VOUCHER_PRINT_LOG.fields.medium], '电子');
    assert.deepEqual(call.values[VOUCHER_PRINT_LOG.fields.salesEntry], ['rec_entry']);
  }
});

test('VPL4 缺销售主表 recordId / 未知媒介 ⇒ 跳过，不写半条', async () => {
  const { gateway, calls } = fakeGateway();
  const service = createVoucherPrintLogService({ gateway, logger: silent });
  const noEntry = await service.record({ job_id: 'job_1', request: { mode: 'voucher' }, requested_by: 'ou_printer' });
  assert.equal(noEntry.skipped, true);
  assert.equal(noEntry.reason, 'missing_sales_entry_record_id');
  const badMedium = await service.record({
    job_id: 'job_2', request: { mode: 'voucher', recordId: 'rec_entry' }, medium: '传真',
  });
  assert.equal(badMedium.skipped, true);
  assert.equal(badMedium.reason, 'unknown_medium');
  assert.equal(calls.length, 0);
});

test('VPL5 写失败 ⇒ ok:false，不抛错；关闭开关 ⇒ 不写', async () => {
  const boom = { async create() { throw new Error('bitable down'); } };
  const failing = createVoucherPrintLogService({ gateway: boom, logger: silent });
  const result = await failing.record({
    job_id: 'job_1', request: { mode: 'voucher', recordId: 'rec_entry' }, requested_by: 'ou_printer',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'create_failed');
  assert.match(result.error, /bitable down/);

  const { gateway, calls } = fakeGateway();
  const off = createVoucherPrintLogService({
    gateway, logger: silent, config: { ...VOUCHER_PRINT_LOG, enabled: false },
  });
  const skipped = await off.record({
    job_id: 'job_2', request: { mode: 'voucher', recordId: 'rec_entry' }, requested_by: 'ou_printer',
  });
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, 'disabled');
  assert.equal(calls.length, 0);
});
