'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCustomerFundsAsyncService } = require('../src/services/customerFundsAsyncService');
const { ASYNC_JOB_TYPES } = require('../src/config/asyncJobs');

test('客户姓名保存异步：入队后由 worker 写客户字段，并返回统一回执', async () => {
  const calls = { enqueued: [], ran: [], updated: [] };
  const asyncJobs = {
    jobIdFor: (type, key) => type + '_job_' + key,
    enqueue: async (input) => { calls.enqueued.push(input); return { job: { status: 'queued' }, created: true }; },
    run: async (input) => { calls.ran.push(input); await input.run(); },
  };
  const fundsService = {
    updateCustomer: async (recordId, customer, contact) => {
      calls.updated.push({ recordId, customer, contact });
      return { recordId, customer, contact };
    },
  };
  const service = createCustomerFundsAsyncService({ fundsService, asyncJobs });
  const result = await service.submit({ recordId: 'rec1', customer: ' 宁宁 ', contact: ' 13800000000 ', submitKey: 'key1' });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(calls.enqueued.length, 1);
  assert.equal(calls.enqueued[0].type, ASYNC_JOB_TYPES.CUSTOMER_FUNDS);
  assert.equal(calls.enqueued[0].jobId, 'customer_funds_job_key1');
  assert.deepEqual(calls.enqueued[0].payload, { recordId: 'rec1', customer: '宁宁', contact: '13800000000' });
  assert.deepEqual(calls.updated, [{ recordId: 'rec1', customer: '宁宁', contact: '13800000000' }]);
  assert.equal(result.jobId, 'customer_funds_job_key1');
  assert.match(result.redirect_url, /\/workbench/);
  assert.equal(result.toast, '数据提交成功，后台自动写入');
});

test('客户姓名保存异步：缺 submitKey / 记录 ID 时不入队', async () => {
  let enqueued = 0;
  const service = createCustomerFundsAsyncService({
    fundsService: { updateCustomer: async () => ({}) },
    asyncJobs: {
      jobIdFor: () => 'j', enqueue: async () => { enqueued += 1; return { job: {}, created: true }; },
      run: async () => {},
    },
  });
  await assert.rejects(service.submit({ recordId: 'rec1', customer: '宁宁' }), /submitKey/);
  await assert.rejects(service.submit({ customer: '宁宁', submitKey: 'k' }), /客户往来记录/);
  assert.equal(enqueued, 0);
});
