'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAcceptanceDocumentService } = require('../src/services/acceptanceDocumentService');

const task = {
  batch_no: 'CGD-20261123-0001',
  accepted_at: '2026-11-23T10:00:00.000Z',
  supplier_record_id: 's1',
  plan: [{ product_record_id: 'p1', item_no: '888-1', color: '茶褐色', size: 38, quantity: 2, actual: 1 }],
};

const harness = ({ write = null, writeThrows = false } = {}) => {
  const calls = [];
  const webhooks = {
    store: { get: async () => ({}), update: async () => {} },
    writeSupplierImageAttachment: async (input) => {
      calls.push(['write', input]);
      if (writeThrows) throw new Error('upload failed');
      return write || { written: true, record_id: 'batch1', file_name: '信踏-验收单.png' };
    },
    sendImage: async () => { calls.push(['image']); return { messageId: 'x' }; },
    sendText: async () => { calls.push(['text']); return { messageId: 'x' }; },
  };
  const batchLocator = { findByBatchNo: async () => { calls.push(['locator']); return []; } };
  const sync = { syncBatch: async (input) => { calls.push(['sync', input]); return { ok: true }; } };
  const service = createAcceptanceDocumentService({
    purchaseWebhooks: webhooks, batchLocator, supplyDocumentSync: sync,
    render: async () => Buffer.from('png'),
  });
  return { service, calls };
};

test('验收单：只写我方单据 + 同步云盘，不再发群/不查群话题', async () => {
  const h = harness();
  const result = await h.service.deliver({ batchNo: task.batch_no, batchRecordId: 'batch1', taskId: 'task1', task, supplierName: '信踏' });
  assert.equal(result.ok, true);
  assert.equal(result.sent, false);
  assert.deepEqual(h.calls.map((call) => call[0]), ['write', 'sync']);
  assert.equal(h.calls[0][1].fileNameSuffix, '验收单');
  assert.equal(h.calls[1][1].batchNo, task.batch_no);
});

test('验收单：我方单据写失败仍返回原因，不抛错', async () => {
  const h = harness({ write: { written: false, reason: 'no_batch_record' } });
  const result = await h.service.deliver({ batchNo: task.batch_no, batchRecordId: 'batch1', taskId: 'task1', task, supplierName: '信踏' });
  assert.equal(result.ok, true);
  assert.equal(result.attachmentWritten, false);
  assert.ok(result.attachmentError);
});

test('验收单：上传附件抛错仍返回原因', async () => {
  const h = harness({ writeThrows: true });
  const result = await h.service.deliver({ batchNo: task.batch_no, batchRecordId: 'batch1', taskId: 'task1', task, supplierName: '信踏' });
  assert.equal(result.ok, true);
  assert.match(result.attachmentError, /upload failed/);
});
