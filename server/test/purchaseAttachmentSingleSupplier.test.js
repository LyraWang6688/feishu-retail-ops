/**
 * 采购「单据」附件追加 / 去重 —— **单供应商**（2026-12-04 起一批一供应商）。
 *
 * 覆盖：
 * 1) 单供应商、2 行明细 ⇒ 主表 1 条、明细 2 条、单据 1 张；
 * 2) 同一请求重放 ⇒ 主表/明细不新增、附件不重复、上传次数不增加；
 * 3) 单据被清空（模拟只回填失败） ⇒ 重出并补回 1 张，不重复上传。
 *
 * 2026-12-04：同批多供应商已退场；本文件只覆盖单供应商，不再覆盖「两供应商同批」。
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.LARK_AGENT_APP_ID = process.env.LARK_AGENT_APP_ID || 'cli_purchase_attach_two';
process.env.LARK_AGENT_APP_SECRET = process.env.LARK_AGENT_APP_SECRET || 'purchase_attach_two_secret';

const { PurchaseWebhookService } = require('../src/services/purchaseWebhookService');
const {
  PurchaseOrderBatchService, attachmentTokens, attachmentNames,
} = require('../src/services/purchaseOrderBatchService');
const { documentFileNameOf } = require('../src/services/supplierSplitService');
const { JsonTaskStore } = require('../src/infrastructure/jsonTaskStore');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const tempDir = (label) => fs.mkdtempSync(path.join(os.tmpdir(), `purchase-attach-${label}-`));

// 语义键 → 物理列名**只从 schema 取**（列名一处定义 ✓；不在用例里再写一份中文字面量）。
const BATCH_NO_FIELD = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields.batchNo;
const DOCUMENT_FIELD = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields.document;
const DETAIL_BATCH_FIELD = V1_BITABLE_SCHEMA.tables.purchaseRequest.fields.batchNo;
const DOCUMENT_FILE_SUFFIX = '采购单';

// ═══════════════════════════════════════════════════════════════════════════
// 假件（**零真表写入**：本文件从头到尾不 require 真实客户端，也不读 `.env`）
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 假 gateway：一张内存表 ＋ **记账**（create / update / 附件上传每一次都留痕）。
 *
 * ⚠️ 附件列要**像飞书那样回填文件名**：真飞书把 `{file_token}` 写进附件列之后，读回来是
 *    `{file_token, name}`（名字来自上传时那个文件）。假件按 `uploadAttachment(filePath)` 的
 *    base name 记下 token→name，`update` 时补上 ✓ —— 这正是"这一组的采购单已经出过了"能被
 *    判出来的物理基础（与 `test/supplierSplitAtGeneration.test.js` 的假件同形状 ✓）。
 */
const createFakeGateway = (seed = {}) => {
  const tables = {};
  Object.entries(seed).forEach(([key, rows]) => {
    tables[key] = (Array.isArray(rows) ? rows : []).map((row, index) => ({
      record_id: row?.record_id || `${key}_seed_${index + 1}`,
      fields: { ...(row?.fields || row || {}) },
    }));
  });
  let sequence = 0;
  const tokenNames = new Map();
  const calls = { create: [], update: [], listAll: [], upload: [] };
  const documentFieldOf = (key) => V1_BITABLE_SCHEMA.tables[key]?.fields?.document || '';
  const physical = (key, values) => {
    const map = V1_BITABLE_SCHEMA.tables[key]?.fields || {};
    const out = {};
    Object.entries(values || {}).forEach(([semanticKey, value]) => {
      if (value === undefined) return;
      out[map[semanticKey] || semanticKey] = value;
    });
    // 附件列：飞书回读时带 `name`（假件按上传时那个文件名补上 ✓）
    const docField = documentFieldOf(key);
    if (docField && Array.isArray(out[docField])) {
      out[docField] = out[docField].map((item) => ({
        file_token: item?.file_token, name: item?.name || tokenNames.get(item?.file_token) || '',
      }));
    }
    return out;
  };
  const gateway = {
    tables,
    calls,
    table(key) { return V1_BITABLE_SCHEMA.tables[key] || null; },
    async listAll(key) {
      calls.listAll.push(key);
      return (tables[key] || []).map((record) => ({ ...record, fields: { ...record.fields } }));
    },
    async get(key, id) { return (tables[key] || []).find((record) => record.record_id === id) || null; },
    async findOneByText(key, semanticKey, expected) {
      const name = V1_BITABLE_SCHEMA.tables[key]?.fields?.[semanticKey];
      const target = String(expected ?? '').trim();
      return (tables[key] || []).find(
        (record) => String(record.fields?.[name] ?? '').trim() === target,
      ) || null;
    },
    async create(key, values) {
      sequence += 1;
      const fields = physical(key, values);
      const record = { record_id: `${key}_${sequence}`, fields };
      tables[key] = [...(tables[key] || []), record];
      calls.create.push({ table: key, values: { ...values }, record_id: record.record_id });
      return { recordId: record.record_id, record };
    },
    async update(key, id, values) {
      const record = (tables[key] || []).find((item) => item.record_id === id);
      if (!record) throw new Error(`记录不存在: ${key}/${id}`);
      Object.assign(record.fields, physical(key, values));
      calls.update.push({ table: key, record_id: id, values: { ...values } });
      return record;
    },
    async uploadAttachment(filePath) {
      calls.upload.push(path.basename(String(filePath || '')));
      const token = `file_token_${calls.upload.length}`;
      tokenNames.set(token, path.basename(String(filePath || '')));
      return token;
    },
  };
  gateway.createdIn = (table) => calls.create.filter((call) => call.table === table);
  return gateway;
};

/** 「报货」那条链的真 `PurchaseWebhookService`（免确认路径）＋ 假出图 / 假飞书。 */
const reportHarness = () => {
  const gateway = createFakeGateway({
    // 尺码管理：报货明细的「尺码」是关联字段，写明细要按号换 record_id ✓
    sizeManagement: [40, 41, 42, 43].map((size) => ({ record_id: `size_${size}`, fields: { 尺码: size } })),
    // 供应商名录：出图那句"@经办人 甲供应商 这批 N 双"要按 record_id 换名字 ✓
    supplier: [
      { record_id: 'sup_a', fields: { 供应商名称: '甲供应商' } },
    ],
  });
  const renders = [];
  const messages = [];
  const service = new PurchaseWebhookService({
    gateway,
    store: new JsonTaskStore({ dir: tempDir('webhook'), idField: 'task_id' }),
    references: {
      resolveProduct: async () => ({ recordId: 'prod_1', record: { record_id: 'prod_1', fields: {} } }),
      resolveSupplier: async () => null,
      resolveBehavior: async () => ({ recordId: 'bh_request', record: { record_id: 'bh_request', fields: {} } }),
    },
    inventory: { applyPurchase: async () => ({}) },
    client: {
      im: {
        image: { create: async () => ({ image_key: 'img_key' }) },
        message: {
          create: async (payload) => {
            messages.push({ kind: 'create', ...payload });
            return { code: 0, data: { message_id: `m_${messages.length}`, thread_id: 'th_1' } };
          },
          reply: async (payload) => {
            messages.push({ kind: 'reply', ...payload });
            return { code: 0, data: { message_id: `m_${messages.length}`, thread_id: 'th_1' } };
          },
        },
      },
    },
    // 假出图：**记下每一次渲染的入参**（哪家供应商、哪一批 ✓）
    images: {
      render: async (input) => {
        renders.push(input);
        return Buffer.from(`png:${input.supplierName || ''}`);
      },
    },
    orderBatches: new PurchaseOrderBatchService({ gateway }),
    batchLocator: { rememberGroupMessage: async () => ({ ok: true }) },
    batchNoGenerator: {
      runExclusive: async (work) => work(),
      next: async () => ({ batchNo: 'CGD-20261018-0001' }),
    },
    sandboxChatId: 'oc_test_group',
  });
  return {
    gateway, service, renders, messages,
  };
};

/** 单供应商报货任务（2026-12-04 起一批一供应商）。 */
const singleSupplierTask = () => ({
  is_batch: true,
  operator_open_id: 'ou_1',
  supplier_record_id: '',
  behavior_record_id: 'bh_request',
  items: [
    line('sup_a', 40, 2),
    line('sup_a', 41, 1),
  ],
});

const line = (supplier, size, quantity, product = 'prod_1') => ({
  product_record_id: product, item_no: product, color: '黑色',
  size, quantity, supplier_record_id: supplier, behavior_record_id: 'bh_request',
});

const seedTask = async (service, taskId, draft) => service.store.create({
  task_id: taskId,
  kind: 'scan_replenish',
  status: 'posting',
  draft,
});

// ── 读数小工具（只看落表结果 / 记账，不重复业务逻辑）──────────────────────────
const batchRows = (h) => h.gateway.tables.purchaseOrderBatch || [];
const detailRows = (h) => h.gateway.tables.purchaseRequest || [];
const documentCell = (h) => batchRows(h)[0]?.fields?.[DOCUMENT_FIELD];
const createsOf = (h, table) => h.gateway.calls.create.filter((call) => call.table === table).length;

// ═══════════════════════════════════════════════════════════════════════════
// 用例 1：单供应商的验收形状（1 主表 + 恰好 2 明细 + 恰好 1 附件）
// ═══════════════════════════════════════════════════════════════════════════

test('A-ATTACH-1 ⭐ 单供应商 ⇒ 主表 1 条 + 明细 2 条 +「单据」1 张', async () => {
  const h = reportHarness();
  const task = await seedTask(h.service, 't_attach_single', singleSupplierTask());
  const result = await h.service.publishPurchaseRequest('t_attach_single', task);

  assert.equal(h.renders.length, 1, '单供应商 ⇒ 1 张采购单');
  assert.equal(h.renders[0].supplierName, '甲供应商');
  assert.equal(result.image_delivery.batch_count, 1, '只有一个批次 ✓');

  assert.equal(batchRows(h).length, 1, '主表恰好 1 条');
  assert.equal(createsOf(h, 'purchaseOrderBatch'), 1, '主表只 create 过 1 次 ✓');
  assert.equal(
    String(batchRows(h)[0].fields[BATCH_NO_FIELD] ?? ''), String(result.batch_no),
    '主表那一行的「报货批次号」= 这一次的批次号 ✓',
  );
  const batchRecordId = batchRows(h)[0].record_id;

  assert.equal(detailRows(h).length, 2, '明细恰好 2 条');
  assert.equal(createsOf(h, 'purchaseRequest'), 2, '明细只 create 过 2 次 ✓');
  for (const record of detailRows(h)) {
    assert.deepEqual(record.fields[DETAIL_BATCH_FIELD], [batchRecordId],
      `每条明细的「${DETAIL_BATCH_FIELD}」都指向**那唯一一条**主表行 ✓`);
  }

  const cell = documentCell(h);
  const tokens = attachmentTokens(cell);
  assert.equal(tokens.length, 1, '「单据」恰好 1 张');
  assert.deepEqual(
    attachmentNames(cell),
    [documentFileNameOf('甲供应商', DOCUMENT_FILE_SUFFIX)],
    '文件名 = 这一家供应商的采购单 ✓',
  );
  assert.equal(result.image_delivery.sent.length, 1, '这一家发出去了 ✓');
});

// ═══════════════════════════════════════════════════════════════════════════
// 用例 2：同一请求重放 ⇒ 主表 / 明细不新增、附件不重复、**零上传**
// ═══════════════════════════════════════════════════════════════════════════

test('A-ATTACH-2 🔴 同一请求重放 ⇒ 主表 1 / 明细 2 / 附件 1 不变，且**上传次数不增加**', async () => {
  const h = reportHarness();
  const task = await seedTask(h.service, 't_attach_replay', singleSupplierTask());
  await h.service.publishPurchaseRequest('t_attach_replay', task);

  const uploadsAfterFirst = h.gateway.calls.upload.length;
  const rendersAfterFirst = h.renders.length;
  const messagesAfterFirst = h.messages.length;
  const tokensAfterFirst = attachmentTokens(documentCell(h));
  assert.deepEqual(
    [batchRows(h).length, detailRows(h).length, tokensAfterFirst.length, uploadsAfterFirst],
    [1, 2, 1, 1],
    '第一次跑完：主表 1 / 明细 2 / 附件 1 / 上传 1 ✓',
  );

  const again = await h.service.store.get('t_attach_replay');
  await h.service.publishPurchaseRequest('t_attach_replay', again);

  assert.equal(batchRows(h).length, 1, '🔴 重放不新增主表 ✓');
  assert.equal(createsOf(h, 'purchaseOrderBatch'), 1, '🔴 主表 create 次数不变 ✓');
  assert.equal(detailRows(h).length, 2, '🔴 重放不新增明细 ✓');
  assert.equal(createsOf(h, 'purchaseRequest'), 2, '🔴 明细 create 次数不变 ✓');
  assert.deepEqual(
    attachmentTokens(documentCell(h)), tokensAfterFirst,
    '🔴 「单据」还是那 1 个 token（能真红：去掉"已存在 ⇒ 跳过"⇒ 变 2 个）',
  );
  assert.equal(
    h.gateway.calls.upload.length, uploadsAfterFirst,
    '🔴 **零上传**：同名图已存在 ⇒ 连素材都不再传一次',
  );
  assert.equal(h.renders.length, rendersAfterFirst, '重放不重新出图 ✓');
  assert.equal(h.messages.length, messagesAfterFirst, '重放不再往群里发 ✓');
});

// ═══════════════════════════════════════════════════════════════════════════
// 用例 3：其中一张同名图已存在 ⇒ **只补缺的那张**、另一张 token 原样保留
// ═══════════════════════════════════════════════════════════════════════════

test('A-ATTACH-3 🔴 单据被清空 ⇒ 重出并补回 1 张（不重复上传）', async () => {
  const h = reportHarness();
  const task = await seedTask(h.service, 't_attach_partial', singleSupplierTask());
  await h.service.publishPurchaseRequest('t_attach_partial', task);

  const uploadsAfterFirst = h.gateway.calls.upload.length;
  const rendersAfterFirst = h.renders.length;
  const [firstToken] = attachmentTokens(documentCell(h));
  assert.equal(uploadsAfterFirst, 1, '第一轮上传 1 次 ✓');
  assert.equal(rendersAfterFirst, 1, '第一轮渲染 1 次 ✓');

  // 模拟「上一次只回填失败 / 单据被清空」
  const fileName = documentFileNameOf('甲供应商', DOCUMENT_FILE_SUFFIX);
  h.gateway.tables.purchaseOrderBatch[0].fields[DOCUMENT_FIELD] = [];

  const again = await h.service.store.get('t_attach_partial');
  await h.service.publishPurchaseRequest('t_attach_partial', again);

  // ① 缺图 ⇒ 重出 1 次、多上传 1 次
  assert.equal(h.renders.length, rendersAfterFirst + 1, '缺图 ⇒ 重新出 1 张');
  assert.equal(h.renders[rendersAfterFirst].supplierName, '甲供应商');
  assert.equal(h.gateway.calls.upload.length, uploadsAfterFirst + 1, '只多上传 1 次');
  assert.equal(h.gateway.calls.upload[uploadsAfterFirst], fileName, '这一次上传的就是缺的那张 ✓');

  // ② 补回 1 个附件；新 token 不是旧 token
  const tokensAfter = attachmentTokens(documentCell(h));
  assert.equal(tokensAfter.length, 1, '补完仍是 1 个附件 ✓');
  assert.notEqual(tokensAfter[0], firstToken, '补进来的是新 token ✓');
  assert.deepEqual(attachmentNames(documentCell(h)), [fileName], '文件名对得上 ✓');

  // ③ 主表 / 明细一行都不新增
  assert.equal(batchRows(h).length, 1, '仍是同一张主表 ✓');
  assert.equal(detailRows(h).length, 2, '明细仍是 2 条、不重复 ✓');
});
