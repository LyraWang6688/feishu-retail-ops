'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSalesVoucherAttachmentService, voucherAttachmentFileName } = require('../src/services/salesVoucherAttachmentService');
const { TABLES } = require('../src/config/v1BitableSchemaTables');

const voucherOf = () => ({ recordId: 'rec_entry', orderNo: 'XSD-20261217-0007', recordedAtText: '2026-12-17 18:48:51', items: [], itemCount: 0 });

test('销售凭证附件：用 digital 主题、文件名沿用 销售凭证_<单号>.png、写入 salesEntry.salesVoucher', async () => {
  const calls = { upload: [], update: [] };
  const gateway = {
    uploadAttachment: async (filePath, options) => { calls.upload.push({ filePath, options, exists: fs.existsSync(filePath) }); return 'file_token_new'; },
    update: async (...args) => { calls.update.push(args); },
  };
  let seenTheme = '';
  const svc = createSalesVoucherAttachmentService({
    gateway,
    loadVoucher: async (q) => { assert.deepEqual(q, { recordId: 'rec_entry' }); return voucherOf(); },
    render: async ({ theme }) => { seenTheme = theme; return { pngFirst: Buffer.from('new-voucher-png'), meta: { width_mm: 80 } }; },
  });
  assert.equal(voucherAttachmentFileName('XSD-20261217-0007'), '销售凭证_XSD-20261217-0007.png');
  const out = await svc.writeVoucherAttachment({ recordId: 'rec_entry', correlation: { task_id: 't1' } });
  assert.equal(out.ok, true);
  assert.equal(seenTheme, 'digital', '销售主表附件必须是电子同款彩色主题');
  assert.equal(calls.upload.length, 1);
  assert.equal(calls.upload[0].exists, true);
  assert.equal(path.basename(calls.upload[0].filePath), '销售凭证_XSD-20261217-0007.png');
  assert.deepEqual(calls.update[0], ['salesEntry', 'rec_entry', { salesVoucher: [{ file_token: 'file_token_new' }] }, { correlation: { task_id: 't1' } }]);
  assert.equal(TABLES.salesEntry.fields.salesVoucher, '销售凭证', 'schema 已登记销售凭证附件字段');
});

test('销售凭证附件：渲染/上传失败只返回失败，不抛（不能把已成功销售打回失败）', async () => {
  const gateway = { uploadAttachment: async () => 'x', update: async () => {} };
  const svc = createSalesVoucherAttachmentService({
    gateway,
    loadVoucher: async () => voucherOf(),
    render: async () => { throw new Error('boom'); },
  });
  const out = await svc.ensureAfterSaleSuccess({ recordId: 'rec_entry', orderNo: 'XSD-20261217-0007' });
  assert.equal(out.ok, false);
  assert.match(out.error, /boom/);
});

test('销售凭证附件：无 uploadAttachment 的测试网关直接 skipped，不调更新', async () => {
  let called = 0;
  const gateway = { update: async () => { called += 1; } };
  const svc = createSalesVoucherAttachmentService({ gateway, loadVoucher: async () => voucherOf(), render: async () => ({ pngFirst: Buffer.from('x') }) });
  const out = await svc.ensureAfterSaleSuccess({ recordId: 'rec_entry' });
  assert.equal(out.skipped, true);
  assert.equal(called, 0);
});

test('销售成功钩子接线：scanWrite 成功尾部 + 留存抵扣新单收口都调 ensureAfterSaleSuccess', () => {
  const sales = fs.readFileSync(path.join(__dirname, '../src/services/scanWrite/sales.js'), 'utf8');
  const retained = fs.readFileSync(path.join(__dirname, '../src/services/retainedDeductionService.js'), 'utf8');
  assert.match(sales, /voucherAttachment\.ensureAfterSaleSuccess\(\{[\s\S]{0,250}recordId: salesEntryRecordId/);
  assert.match(retained, /createSalesVoucherAttachmentService\(\{ gateway: this\.gateway \}\)\.ensureAfterSaleSuccess\(\{ recordId: newEntryId/);
});

test('销售凭证附件：货号 Lookup 未就绪时 fresh 回读明细，就绪后才渲染（不写「—」快照）', async () => {
  const pending = { ...voucherOf(), itemCount: 1, items: [{ detailRecordId: 'rec_d1', code: '—' }] };
  const ready = { ...voucherOf(), itemCount: 1, items: [{ detailRecordId: 'rec_d1', code: '5001' }] };
  let loads = 0; const refreshes = []; let rendered = 0;
  const gateway = { uploadAttachment: async () => 'ft_ready', update: async () => {} };
  const svc = createSalesVoucherAttachmentService({
    gateway, loadVoucher: async () => (++loads === 1 ? pending : ready),
    refreshLookup: async (_gateway, tableKey, detailId) => { refreshes.push([tableKey, detailId]); },
    sleep: async () => {}, now: () => 0, lookupTimeoutMs: 1000, lookupPollMs: 1,
    render: async ({ voucher }) => { rendered += 1; assert.equal(voucher.items[0].code, '5001'); return { pngFirst: Buffer.from('ready-png'), meta: {} }; },
  });
  const out = await svc.writeVoucherAttachment({ recordId: 'rec_entry' });
  assert.equal(out.ok, true);
  assert.equal(loads, 2, '先读一次发现空货号，fresh 后再读一次');
  assert.deepEqual(refreshes, [['salesDetail', 'rec_d1']]);
  assert.equal(rendered, 1, '只渲染货号已就绪的版本');
});

test('销售凭证附件：Lookup 超时仍为空 → 不渲染/不上传/不更新，ensureAfterSaleSuccess 返回失败', async () => {
  const pending = { ...voucherOf(), itemCount: 1, items: [{ detailRecordId: 'rec_d1', code: '—' }] };
  let sideEffects = 0; let rendered = 0;
  const gateway = { uploadAttachment: async () => { sideEffects += 1; return 'x'; }, update: async () => { sideEffects += 1; } };
  const svc = createSalesVoucherAttachmentService({
    gateway, loadVoucher: async () => pending, refreshLookup: async () => {}, sleep: async () => {},
    now: () => 0, lookupTimeoutMs: 0, render: async () => { rendered += 1; return { pngFirst: Buffer.from('x') }; },
  });
  const out = await svc.ensureAfterSaleSuccess({ recordId: 'rec_entry' });
  assert.equal(out.ok, false);
  assert.match(out.error, /Lookup/);
  assert.equal(rendered, 0, '不渲染缺货号的错凭证');
  assert.equal(sideEffects, 0, '不上传、不写附件字段');
});
