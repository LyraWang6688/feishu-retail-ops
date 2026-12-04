'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CRITICAL_READ_RETRY } = require('../src/config/gatewayReadRetry');
const { createPurchaseDetailIdAllocator, readPurchaseRequestsForTask } = require('../src/services/purchaseDetailId');

test('PURCHASE-RETRY1 配置：最多 6 次，1s 起，封顶 15s', () => {
  assert.equal(CRITICAL_READ_RETRY.maxRetries, 5);
  assert.equal(CRITICAL_READ_RETRY.baseDelayMs, 1000);
  assert.equal(CRITICAL_READ_RETRY.factor, 2);
  assert.equal(CRITICAL_READ_RETRY.maxDelayMs, 15000);
  assert.ok(Array.isArray(CRITICAL_READ_RETRY.larkCodes));
});

test('PURCHASE-RETRY2 采购明细分配器自己读 purchaseRequest 时带 retry', async () => {
  let seen = null;
  const gateway = {
    table: () => ({ fields: { batchNo: '报货批次号', detailId: '采购明细ID' } }),
    listAll: async (table, options) => {
      seen = { table, options };
      return [];
    },
  };
  const allocator = createPurchaseDetailIdAllocator({ gateway });
  const cursor = await allocator.open({ batchRecordId: 'batch_1', batchNo: 'CGD-TEST-0001' });
  assert.equal(cursor.peek(), 1);
  assert.deepEqual(seen, { table: 'purchaseRequest', options: { retry: CRITICAL_READ_RETRY } });
});

test('PURCHASE-RETRY3 采购明细快照按任务幂等键前缀精确读，失败才整表回退', async () => {
  const calls = [];
  const gateway = {
    table: () => ({ fields: { idempotencyKey: '幂等键' } }),
    listByFilter: async (table, filter, options) => {
      calls.push({ table, filter, options });
      return [{ record_id: 'detail_1' }];
    },
    listAll: async () => { throw new Error('should not fallback'); },
  };
  const rows = await readPurchaseRequestsForTask({ gateway, taskId: 'task1' });
  assert.deepEqual(rows, [{ record_id: 'detail_1' }]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].filter, /CurrentValue\.\[幂等键\]\.contains\("purchase_request:task1:"\)/);
  assert.deepEqual(calls[0].options, { retry: CRITICAL_READ_RETRY });
});

test('PURCHASE-RETRY4 采购写库/查询/待办读 purchaseRequest 都挂统一 retry 或精确读', () => {
  const root = path.join(__dirname, '..', 'src', 'services');
  const webhook = fs.readFileSync(path.join(root, 'purchaseWebhookService.js'), 'utf8');
  assert.match(webhook, /readPurchaseRequestsForTask/, '采购写库必须用按任务幂等键前缀精确读');
  const pending = fs.readFileSync(path.join(root, 'purchasePendingBatchService.js'), 'utf8');
  assert.match(pending, /CRITICAL_READ_RETRY/, '写入后台的 purchaseRequest 读仍用关键读');
  assert.match(pending, /retry: CRITICAL_READ_RETRY/, '写入后台的 purchaseRequest 读必须带 retry');
  const page = fs.readFileSync(path.join(root, 'purchaseQueryService.js'), 'utf8');
  assert.match(page, /createPageReadPolicy/, '验收查询必须走页面读预算');
  assert.equal(page.includes('CRITICAL_READ_RETRY'), false, '验收查询不再用后台关键读重试');
});
