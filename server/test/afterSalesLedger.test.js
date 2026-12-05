'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAfterSalesLedgerService } = require('../src/services/afterSalesLedgerService');
const { createAfterSalesAsyncService } = require('../src/services/afterSalesAsyncService');
const { JsonTaskStore } = require('../src/infrastructure/jsonTaskStore');
const { jobIdFor } = require('../src/services/asyncJobStore');
const { ASYNC_JOB_TYPES } = require('../src/config/asyncJobs');

const UUID = () => crypto.randomUUID();
const NOW = Date.parse('2026-12-05T10:00:00+08:00');

const makeGateway = () => {
  const tables = {
    afterSalesLedger: { fields: {
      requestId: '请求ID', afterSalesType: '售后类型', completedAt: '售后完成日',
      salesEntry: '原销售主表', originalDetail: '原销售明细', moneyAction: '资金处理',
      moneyRecord: 'S交易明细', newDetail: '换货新明细', diffAmount: '差价金额',
      afterSalesBy: '售后人', dataSource: '数据来源', remark: '备注',
    } },
    behavior: { fields: { code: '行为编码', name: '行为名称' } },
  };
  const state = {
    behaviors: [
      { record_id: 'behavior_return', fields: { 行为编码: 'SALE_RETURN', 行为名称: '退货' } },
      { record_id: 'behavior_exchange', fields: { 行为编码: 'SALE_EXCHANGE', 行为名称: '换货' } },
    ],
    records: [],
    calls: { create: [], listByFilter: [] },
  };
  const toFeishu = (key, fields = {}) => Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [tables[key].fields[name] || name, value]),
  );
  const gateway = {
    table: (key) => tables[key],
    listAll: async (key) => (key === 'behavior' ? state.behaviors : []),
    listByFilter: async (key, filter) => {
      state.calls.listByFilter.push({ key, filter });
      const match = String(filter || '').match(/"([^"]+)"/);
      const requestId = match ? match[1] : '';
      return state.records.filter((row) => row.fields['请求ID'] === requestId).slice(0, 1);
    },
    create: async (key, fields) => {
      const mapped = toFeishu(key, fields);
      state.calls.create.push({ key, fields: mapped });
      const recordId = `ledger_${state.records.length + 1}`;
      state.records.push({ record_id: recordId, fields: mapped });
      return { recordId };
    },
  };
  return { gateway, state };
};

const serviceOf = () => {
  const h = makeGateway();
  const service = createAfterSalesLedgerService({ gateway: h.gateway, now: () => NOW });
  return { ...h, service };
};

test('退货退款：写原明细 + 退款 S 记录 + 售后完成日', async () => {
  const { service, state } = serviceOf();
  const requestId = UUID();
  const result = await service.recordFromExecution({
    payload: { requestId, operatorOpenId: 'ou_operator1' },
    result: {
      action: 'return', requestId, salesEntryRecordId: 'entry_1', detailRecordId: 'detail_1',
      money: { kind: 'refund', payment_record_id: 'pay_1' }, moneyMode: 'refund',
    },
  });
  assert.equal(result.created, true);
  assert.equal(state.calls.create.length, 1);
  const fields = state.calls.create[0].fields;
  assert.equal(fields['请求ID'], requestId);
  assert.deepEqual(fields['售后类型'], ['behavior_return']);
  assert.equal(fields['售后完成日'], NOW);
  assert.deepEqual(fields['原销售主表'], ['entry_1']);
  assert.deepEqual(fields['原销售明细'], ['detail_1']);
  assert.equal(fields['资金处理'], '退款');
  assert.deepEqual(fields['S交易明细'], ['pay_1']);
  assert.equal(fields['差价金额'], 0);
  assert.equal(fields['数据来源'], '线上');
  assert.deepEqual(fields['售后人'], [{ id: 'ou_operator1' }]);
});

test('退货留存：资金处理=留存，S记录照写', async () => {
  const { service, state } = serviceOf();
  await service.recordFromExecution({
    payload: { requestId: UUID(), operatorOpenId: 'ou_operator1' },
    result: {
      action: 'return', requestId: UUID(), salesEntryRecordId: 'entry_1', detailRecordId: 'detail_1',
      money: { kind: 'retained', payment_record_id: 'pay_retain' }, moneyMode: 'retained',
    },
  });
  const fields = state.calls.create[0].fields;
  assert.equal(fields['资金处理'], '留存');
  assert.deepEqual(fields['S交易明细'], ['pay_retain']);
});

test('换货补差价：原明细 + 新明细 + 差价 S 记录', async () => {
  const { service, state } = serviceOf();
  await service.recordFromExecution({
    payload: { requestId: UUID() },
    result: {
      action: 'exchange', requestId: UUID(), salesEntryRecordId: 'entry_1', detailRecordId: 'detail_old',
      newDetail: { record_id: 'detail_new' }, moneyMode: 'collect', diffAmount: 10,
      money: { payment_record_id: 'pay_diff' },
    },
  });
  const fields = state.calls.create[0].fields;
  assert.deepEqual(fields['售后类型'], ['behavior_exchange']);
  assert.deepEqual(fields['换货新明细'], ['detail_new']);
  assert.equal(fields['资金处理'], '补差价');
  assert.deepEqual(fields['S交易明细'], ['pay_diff']);
  assert.equal(fields['差价金额'], 10);
});

test('换货无差价：资金处理=无差价，不写 S 记录', async () => {
  const { service, state } = serviceOf();
  await service.recordFromExecution({
    payload: { requestId: UUID() },
    result: {
      action: 'exchange', requestId: UUID(), salesEntryRecordId: 'entry_1', detailRecordId: 'detail_old',
      newDetail: { record_id: 'detail_new' }, moneyMode: '', diffAmount: 0, money: null,
    },
  });
  const fields = state.calls.create[0].fields;
  assert.equal(fields['资金处理'], '无差价');
  assert.equal(fields['S交易明细'], undefined);
  assert.equal(fields['差价金额'], 0);
});

test('幂等：同一请求ID 第二次只回读，不再创建', async () => {
  const { service, state } = serviceOf();
  const requestId = UUID();
  const args = {
    payload: { requestId },
    result: { action: 'return', requestId, salesEntryRecordId: 'entry_1', detailRecordId: 'detail_1', money: { kind: 'refund', payment_record_id: 'pay_1' } },
  };
  const first = await service.recordFromExecution(args);
  const second = await service.recordFromExecution(args);
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.recordId, first.recordId);
  assert.equal(state.calls.create.length, 1);
});

test('补录：数据来源=补录，完成日用任务 completed_at', async () => {
  const { service, state } = serviceOf();
  const requestId = UUID();
  await service.recordFromTask({
    request_id: requestId,
    completed_at: '2026-12-04T08:02:16.884Z',
    result: {
      action: 'exchange', requestId, salesEntryRecordId: 'entry_1', detailRecordId: 'detail_old',
      newDetail: { record_id: 'detail_new' }, diffAmount: 10, money: { payment_record_id: 'pay_diff' },
    },
  });
  const fields = state.calls.create[0].fields;
  assert.equal(fields['数据来源'], '补录');
  assert.equal(fields['售后完成日'], Date.parse('2026-12-04T08:02:16.884Z'));
});

test('异步任务完成后才写流水：onExecuted 收到 result/payload', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'after-sales-ledger-job-'));
  const store = new JsonTaskStore({ dir, idField: 'job_id' });
  const requestId = UUID();
  const executed = [];
  const jobs = createAfterSalesAsyncService({
    store,
    execute: async () => ({
      action: 'return', requestId, salesEntryRecordId: 'entry_1', detailRecordId: 'detail_1',
      money: { kind: 'refund', payment_record_id: 'pay_1' },
    }),
    onExecuted: async ({ payload, result }) => { executed.push({ payload, result }); },
  });
  await jobs.enqueue({ type: 'return', requestId, payload: { requestId, operatorOpenId: 'ou_operator1' } });
  const jobId = jobIdFor(ASYNC_JOB_TYPES.AFTER_SALES, `return:${requestId}`);
  const started = Date.now();
  while (Date.now() - started < 5000) {
    if ((await store.get(jobId))?.status === 'succeeded') break;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  assert.equal((await store.get(jobId))?.status, 'succeeded');
  assert.equal(executed.length, 1, '成功后只写一次流水');
  assert.equal(executed[0].result.requestId, requestId);
  assert.equal(executed[0].payload.operatorOpenId, 'ou_operator1');
});