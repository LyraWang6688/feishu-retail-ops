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

test('验收单追加通知：接收人改成本次验收人（openId + 姓名）', async () => {
  const h = harness();
  const notificationModule = require('../src/services/workbenchNotificationService');
  const original = notificationModule.getSharedWorkbenchNotificationService;
  let appended = null;
  notificationModule.getSharedWorkbenchNotificationService = () => ({
    appendBatchImage: (input) => { appended = input; return null; },
  });
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await h.service.deliver({
      batchNo: task.batch_no, batchRecordId: 'batch1', taskId: 'task1', task, supplierName: '信踏',
      operatorOpenId: 'ou_acceptor', operatorName: '邯美皮鞋2号',
    });
  } finally {
    notificationModule.getSharedWorkbenchNotificationService = original;
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
  assert.ok(appended, '验收单应追加到工作台通知');
  assert.equal(appended.toOpenId, 'ou_acceptor');
  assert.equal(appended.toName, '邯美皮鞋2号');
});

test('验收单通知：原采购申请通知找不到时，新建「验收完成」通知并带验收单图', async () => {
  const h = harness();
  const notificationModule = require('../src/services/workbenchNotificationService');
  const original = notificationModule.getSharedWorkbenchNotificationService;
  let appended = null;
  let upserted = null;
  notificationModule.getSharedWorkbenchNotificationService = () => ({
    appendBatchImage: (input) => { appended = input; return null; },
    upsertBatchImages: (input) => { upserted = input; return { id: 1 }; },
  });
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await h.service.deliver({
      batchNo: task.batch_no, batchRecordId: 'batch1', taskId: 'task1', task, supplierName: '信踏',
      operatorOpenId: 'ou_acceptor', operatorName: '邯美皮鞋2号',
    });
  } finally {
    notificationModule.getSharedWorkbenchNotificationService = original;
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
  assert.ok(appended, '先尝试追加到原采购申请通知');
  assert.ok(upserted, 'appendBatchImage 返回 null 时必须兜底新建，不能再静默丢验收单');
  assert.equal(upserted.batchNo, task.batch_no);
  assert.equal(upserted.title, '验收完成');
  assert.equal(upserted.text, task.batch_no);
  assert.equal(upserted.note, '已验收');
  assert.equal(upserted.images.length, 1);
  assert.equal(upserted.images[0].name, '信踏-验收单.png');
  assert.equal(upserted.images[0].buffer.toString(), 'png');
  assert.equal(upserted.toOpenId, 'ou_acceptor');
  assert.equal(upserted.toName, '邯美皮鞋2号');
});
