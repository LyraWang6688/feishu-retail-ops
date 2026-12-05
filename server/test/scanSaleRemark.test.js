'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { saleFormHtml } = require('../src/views/scanPage/paymentBlock');
const { createScanSessionService } = require('../src/services/scanSessionService');
const { SCAN_PAGE } = require('../src/config/scanPage');
const { SCAN_WRITE } = require('../src/config/scanWrite');
const { prepareSubmitDraft } = require('../src/services/scanWrite/submitDraft');
const { captureCurrentForm } = require('../src/services/salesDraftSnapshotService');
const { buildSalePayload } = require('../src/services/salesPayload');

const write = (extra = {}) => ({
  texts: SCAN_WRITE.texts,
  fields: SCAN_WRITE.fields,
  actions: SCAN_WRITE.actions,
  postAction: '/r/rec_1',
  saleKey: 'scan_sale:1',
  draft: { lines: [] },
  draftForm: {},
  remarkValue: '',
  remarkMaxLength: SCAN_WRITE.sale.remarkMaxLength,
  paymentMethods: [],
  ...extra,
});

test('AC-RMK1 货品页：金额下面有非必填的多行备注（maxlength 200）', () => {
  const html = saleFormHtml({ rows: [] }, write({ remarkValue: '客户说下午送' }), {
    flow: { id: 'sales', steps: [{ type: 'goods' }] }, flowContext: {},
  }, SCAN_PAGE);
  assert.match(html, /备注（可不填）/);
  assert.match(html, /<textarea[^>]*name="remark"[^>]*maxlength="200"/);
  assert.match(html, /客户说下午送/, '重渲染要回填她刚填的备注');
  const textarea = html.slice(html.indexOf('<textarea'), html.indexOf('</textarea>') + 11);
  assert.doesNotMatch(textarea, /required/, '备注不是必填');
});

test('AC-RMK2 售后换货货品页不渲染备注', () => {
  const html = saleFormHtml({ rows: [] }, write(), {
    flow: { id: 'afterSalesExchange', steps: [{ type: 'goods' }] }, flowContext: {},
  }, SCAN_PAGE);
  assert.doesNotMatch(html, /name="remark"/);
});

test('AC-RMK3 货品页提交：备注写进会话（trim + 200 字截断）', async () => {
  let saved = null;
  const writeService = {
    sessions: { get: async () => ({ sale: { lines: [] } }) },
    saveDraftLines: async (openId, patch) => { saved = patch; },
  };
  await prepareSubmitDraft({
    writeService,
    openId: 'ou_1',
    body: { remark: '  客户说下午送  ' },
    fields: SCAN_WRITE.fields,
    asList: () => [],
    parsePaymentRows: () => [],
    writeConfig: { session: { statuses: { draft: 'draft' } }, sale: { remarkMaxLength: 200 } },
  });
  assert.equal(saved.remark, '客户说下午送');
  assert.equal(saved.paymentStep, 'pending');
});

test('AC-RMK4 草稿快照包含备注', () => {
  const form = captureCurrentForm({ body: { remark: '放门口' }, productRecordId: 'rec_1' });
  assert.equal(form.remark, '放门口');
});

test('AC-RMK5 销售 payload 带 remark（异步链路也会冻结）', () => {
  const out = buildSalePayload({
    openId: 'ou_1', orderNo: 'XSD-1', remark: '放门口',
    lines: [{ productRecordId: 'rec_p', size: 41, tradeTypeCode: 'SPOT', actualAmount: 99 }],
    payments: [{ method: '微信扫码', amount: 99 }],
  });
  assert.equal(out.ok, true);
  assert.equal(out.payload.remark, '放门口');
});

test('AC-RMK6 同一订单内备注保留；提交成功 / 清空本单后不再带旧备注', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sale-remark-clear-'));
  try {
    const sessions = createScanSessionService({ config: SCAN_WRITE, dir });
    const openId = 'ou_remark_clear';

    // 同一单：货品页提交后备注还在（整单备注）。
    await sessions.saveSaleProgress(openId, { remark: '上一单的备注', draft_form: { remark: '快照里的旧备注' } });
    assert.equal((await sessions.get(openId)).sale.remark, '上一单的备注');

    // 提交成功：备注和草稿快照都要清，下一单不能回填。
    await sessions.completeSale(openId, { key: 'scan_sale:test:1', result: {} });
    const afterComplete = (await sessions.get(openId)).sale;
    assert.equal(afterComplete.remark, '');
    assert.equal(afterComplete.draft_form, null);

    // 清空本单：同样清掉。
    await sessions.saveSaleProgress(openId, { remark: '加错一双前的备注', draft_form: { remark: '旧快照' } });
    await sessions.clearSale(openId);
    const afterClear = (await sessions.get(openId)).sale;
    assert.equal(afterClear.remark, '');
    assert.equal(afterClear.draft_form, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
