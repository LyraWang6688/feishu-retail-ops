const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PurchaseWebhookService } = require('../src/services/purchaseWebhookService');
const { PurchaseBatchNoGenerator } = require('../src/services/purchaseBatchNoGenerator');
const { JsonTaskStore } = require('../src/infrastructure/jsonTaskStore');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { PurchaseBatchLocator } = require('../src/services/purchaseBatchLocator');
const {
  resolvePurchaseBatchNoConfig,
  formatBatchDate,
} = require('../src/config/purchaseBatchNo');

// ⭐ 2026-10-07 业务负责人：报货批次号**不再手填**，改由后端代码生成
//   （格式 `七匹狼吉祥鸟-20261007-0003` = 供应商 + 上海日期 + 4 位补零序号，每天归零）。
//
// 这个文件把验收标准逐条钉住（编号与 task brief 一致）：
//   ① 一批（一包）只出一个号、格式逐字 `七匹狼吉祥鸟-20261007-0001`
//   ② 同天第 2 包 → `0002`
//   ③ 跨天归零
//   ④ 补零（第 10 个 → `0010`）
//   ⑤ 重投 / 重试不生成第二个号
//   ⑥ 并发不重号
//   ⑫ 旧数据 / 旧格式号零改动（且不参与计数）
//   ⑬ 群准入 / 定位认得 `CGD-`
//
// ⚠️ 测试数据是**编的**，但都符合业务常理（报货不会有 0 双、一双鞋就是整数双）。

process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';
process.env.PURCHASE_CHAT_ID = process.env.PURCHASE_CHAT_ID || 'oc_test_purchase_group';

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'purchase-batch-no-'));
const table = (key) => V1_BITABLE_SCHEMA.tables[key];

const mapFields = (tableKey, semanticValues) => {
  const schema = V1_BITABLE_SCHEMA.tables[tableKey];
  const out = {};
  Object.entries(semanticValues || {}).forEach(([key, value]) => {
    const fieldName = schema?.fields?.[key];
    if (!fieldName) throw new Error(`未配置语义字段: ${tableKey}.${key}`);
    if (value !== undefined) out[fieldName] = value;
  });
  return out;
};

const SIZE_RECORDS = [36, 37].map((size) => ({ record_id: `size_${size}`, fields: { 尺码: size } }));

const makeGateway = (records = {}) => ({
  uploads: [],
  table,
  get: async (tableKey, recordId) => (records[tableKey] || []).find((r) => r.record_id === recordId) || null,
  listAll: async (tableKey) => {
    if (tableKey === 'sizeManagement' && !records.sizeManagement) return SIZE_RECORDS;
    if (tableKey === 'behavior' && !records.behavior) return [];
    return records[tableKey] || [];
  },
  create: async (tableKey, semanticValues) => {
    const fields = mapFields(tableKey, semanticValues);
    const recordId = `new_${tableKey}_${(records[tableKey] || []).length + 1}`;
    const record = { record_id: recordId, fields };
    (records[tableKey] ||= []).push(record);
    return { recordId, record };
  },
  update: async (tableKey, recordId, semanticValues) => {
    const patch = mapFields(tableKey, semanticValues);
    const record = (records[tableKey] || []).find((r) => r.record_id === recordId);
    if (record) record.fields = { ...record.fields, ...patch };
    return record || { record_id: recordId };
  },
  uploadAttachment: async (filePath) => {
    (makeGateway.lastUploads ||= []).push(filePath);
    return `file_token_${(makeGateway.lastUploads || []).length}`;
  },
});


const makeService = (options = {}) => {
  const gateway = options.gateway || makeGateway();
  const store = options.store || new JsonTaskStore({ dir: tempDir() });
  const service = new PurchaseWebhookService({
    gateway,
    store,
    references: {
      resolveProduct: async () => ({
        recordId: 'prod_1',
        record: { record_id: 'prod_1', fields: { 编号: '8088黑', 货号: '8088', 颜色: [{ text: '黑色' }], 供应商: [{ record_ids: ['sup_1'] }] } },
      }),
      resolveSupplier: async () => ({ recordId: 'sup_1', record: { record_id: 'sup_1', fields: { 供应商名称: '金猴' } } }),
    },
    inventory: { applyPurchase: async () => ({}) },
    client: {
      im: {
        image: { create: async () => ({ image_key: 'img_key' }) },
        message: {
          create: async () => ({ code: 0, msg: 'success' }),
          reply: async () => ({ code: 0, msg: 'success' }),
        },
      },
    },
    images: { render: async () => Buffer.from('fake-png') },
    batchReadMaxRetries: 1,
    batchReadRetryDelay: 0,
    // ⚠️ 2026-10-12 删掉了这里的「归批窗口」夹具键：它属于**已退场的**报货归批窗口
    //    （那份配置 2026-10-09 随表单入口一起删除）⇒ `src/` 里**零读取点**，留着会让人以为还能配。
    batchLocatorStore: options.batchLocatorStore,
    // ⭐ 注入固定时钟（照 ④ 的写法）：批次号的"今天"取自**真实时钟**，
    //    不钉住它，跨午夜后断言里的 `未标注-20261007-…` 会变成 `CGD-20261008-…`（②/⑥ 曾因此变红）。
    batchNoGenerator: options.now
      ? new PurchaseBatchNoGenerator({
        gateway, now: options.now, settings: resolvePurchaseBatchNoConfig({}),
      })
      : undefined,
  });
  return { service, store, gateway };
};


// 「入口把号写回这一包的记录」是异步的（accept 里 await 完成才入队）；
// 但 process() 是 setImmediate 之后才跑。断言"号"要等写回落定。

// ── 生成器本身：格式 / 计数 / 跨天 / 补零 ───────────────────────────────────────

test('① 格式逐字：供应商-上海日期-4 位补零序号（今天的第一个号就是 0001）', async () => {
  // 2026-10-07 10:00（上海）= 02:00Z
  const now = () => new Date('2026-10-07T02:00:00Z');
  const gateway = makeGateway({ purchaseOrderBatch: [] });
  const generator = new PurchaseBatchNoGenerator({
    gateway, now, settings: resolvePurchaseBatchNoConfig({}),
  });
  const first = await generator.next({ source: 'intake', taskId: 'task_1', supplierName: '七匹狼吉祥鸟' });
  assert.equal(first.batchNo, '七匹狼吉祥鸟-20261007-0001');
  assert.equal(first.sequence, 1);
  assert.equal(first.todayCount, 0);
  assert.equal(first.attempts, 1);
  assert.equal(first.datePart, '20261007');
});


test('①b 全公司当天统一递增：不同供应商也共用序号', async () => {
  const gateway = makeGateway({ purchaseOrderBatch: [] });
  const generator = new PurchaseBatchNoGenerator({
    gateway, now: () => new Date('2026-10-07T02:00:00Z'), settings: resolvePurchaseBatchNoConfig({}),
  });
  const first = await generator.next({ supplierName: '七匹狼吉祥鸟' });
  const second = await generator.next({ supplierName: '三星' });
  assert.equal(first.batchNo, '七匹狼吉祥鸟-20261007-0001');
  assert.equal(second.batchNo, '三星-20261007-0002');
});

test('① 号源只有「报货批次」一张表：表里今天的号参与计数，生成 0002', async () => {
  const gateway = makeGateway({
    purchaseOrderBatch: [{ record_id: 'bat_1', fields: { 报货批次号: '未标注-20261007-0001', 幂等键: 'k1' } }],
  });
  const generator = new PurchaseBatchNoGenerator({
    gateway, now: () => new Date('2026-10-07T02:00:00Z'), settings: resolvePurchaseBatchNoConfig({}),
  });
  const next = await generator.next();
  assert.equal(next.batchNo, '未标注-20261007-0002');
  assert.equal(next.todayCount, 1, '只数「报货批次」那一张表');
});

test('② 同一天取 max+1（不是条数+1）：已有 0001 / 0003 → 下一个是 0004', async () => {
  const gateway = makeGateway({
    // 两条号、中间有空洞（某号作废）：条数+1 会给出 0003（撞号），max+1 才安全。
    purchaseOrderBatch: [
      { record_id: 'bat_1', fields: { 报货批次号: '未标注-20261007-0001', 幂等键: 'k1' } },
      { record_id: 'bat_3', fields: { 报货批次号: '未标注-20261007-0003', 幂等键: 'k3' } },
    ],
  });
  const generator = new PurchaseBatchNoGenerator({
    gateway, now: () => new Date('2026-10-07T02:00:00Z'), settings: resolvePurchaseBatchNoConfig({}),
  });
  const next = await generator.next();
  assert.equal(next.batchNo, '未标注-20261007-0004');
  assert.equal(next.sequence, 4);
  assert.equal(next.todayCount, 2);
});

test('④ 补零：今天第 10 个 → 0010', async () => {
  const existing = Array.from({ length: 9 }, (_, index) => ({
    record_id: `bat_${index + 1}`,
    fields: { 报货批次号: `未标注-20261007-000${index + 1}`, 幂等键: `k${index}` },
  }));
  const gateway = makeGateway({ purchaseOrderBatch: existing });
  const generator = new PurchaseBatchNoGenerator({
    gateway,
    now: () => new Date('2026-10-07T02:00:00Z'),
    settings: resolvePurchaseBatchNoConfig({}),
  });
  const next = await generator.next();
  assert.equal(next.batchNo, '未标注-20261007-0010');
  assert.equal(next.sequence, 10);
  assert.equal(next.todayCount, 9);
});

test('③ 跨天归零：昨天到 0009，今天第一个仍然是 0001', async () => {
  const gateway = makeGateway({
    purchaseOrderBatch: [
      { record_id: 'bat_y', fields: { 报货批次号: '未标注-20261006-0009', 幂等键: 'ky' } },
    ],
  });
  const generator = new PurchaseBatchNoGenerator({
    gateway,
    now: () => new Date('2026-10-07T02:00:00Z'),
    settings: resolvePurchaseBatchNoConfig({}),
  });
  const next = await generator.next();
  assert.equal(next.batchNo, '未标注-20261007-0001');
  assert.equal(next.todayCount, 0, '只数"同一天"的号');
});

test('⑫ 旧号不主动改，但当天已有号仍参与 max+1，避免迁移前撞号', async () => {
  const gateway = makeGateway({
    purchaseOrderBatch: [
      { record_id: 'bat_old_1', fields: { 报货批次号: '202610071', 幂等键: 'k1' } },
      { record_id: 'bat_old_2', fields: { 报货批次号: '202610072', 幂等键: 'k2' } },
      { record_id: 'bat_old_3', fields: { 报货批次号: 'BH-20261007-0001', 幂等键: 'k3' } },
      { record_id: 'bat_old_4', fields: { 报货批次号: 'CGD-20261007-00012', 幂等键: 'k4' } },
    ],
  });
  const generator = new PurchaseBatchNoGenerator({
    gateway,
    now: () => new Date('2026-10-07T02:00:00Z'),
    settings: resolvePurchaseBatchNoConfig({}),
  });
  const next = await generator.next();
  assert.equal(next.batchNo, '未标注-20261007-0002');
  assert.equal(next.todayCount, 1, 'BH 老号当天仍被计入，避免迁移前撞号');
  assert.deepEqual(
    (await gateway.listAll('purchaseOrderBatch')).map((row) => row.fields['报货批次号']),
    ['202610071', '202610072', 'BH-20261007-0001', 'CGD-20261007-00012'],
  );
});

test('② 号源只有「报货批次」一张表：别的任何一张表一被读就抛，生成照常', async () => {
  const gateway = makeGateway({
    purchaseOrderBatch: [{ record_id: 'bat_1', fields: { 报货批次号: '未标注-20261007-0001' } }],
  });
  const originalListAll = gateway.listAll;
  // ⭐ 2026-10-09：号源收窄成**一张表** —— 原先还要并上「信息填写」那一列
  //   （入口按包写回 / 退货也消耗号），那张表已被业务负责人整表删除。
  //   这里把"读别的表"变成硬失败：只要生成器还去读第二张表，这条用例当场红。
  gateway.listAll = async (tableKey) => {
    if (tableKey !== 'purchaseOrderBatch') throw new Error(`取号只许读「报货批次」，实际读了：${tableKey}`);
    return originalListAll(tableKey);
  };
  const generator = new PurchaseBatchNoGenerator({
    gateway, now: () => new Date('2026-10-07T02:00:00Z'), settings: resolvePurchaseBatchNoConfig({}),
  });
  const next = await generator.next();
  assert.equal(next.batchNo, '未标注-20261007-0002', '只数「报货批次」，不再跨表求并集');
});

test('③/④/② 配置先行：日期格式 / 位数 / 时区都是配置', async () => {
  const gateway = makeGateway({ purchaseOrderBatch: [] });
  const generator = new PurchaseBatchNoGenerator({
    gateway,
    now: () => new Date('2026-10-07T16:30:00Z'), // 上海 = 2026-10-08 00:30（跨天由时区决定）
    settings: resolvePurchaseBatchNoConfig({
      PURCHASE_BATCH_NO_DATE_FORMAT: 'YYYY-MM-DD',
      PURCHASE_BATCH_NO_DIGITS: '3',
      PURCHASE_BATCH_NO_TIMEZONE: 'Asia/Shanghai',
    }),
  });
  const next = await generator.next({ supplierName: '测试供应商' });
  assert.equal(next.batchNo, '测试供应商-2026-10-08-001', '时区决定"今天"，格式与位数都来自配置');

  assert.throws(() => resolvePurchaseBatchNoConfig({ PURCHASE_BATCH_NO_DATE_FORMAT: 'MMDD' }), /必须含 YYYY/);
  assert.throws(() => resolvePurchaseBatchNoConfig({ PURCHASE_BATCH_NO_DIGITS: 'x' }), /整数/);
  const custom = resolvePurchaseBatchNoConfig({ PURCHASE_BATCH_NO_DATE_FORMAT: 'YYYY-MM-DD' });
  assert.equal(formatBatchDate(new Date('2026-10-07T02:00:00Z'), custom), '2026-10-07');
});

// ── 取号的幂等 / 并发保护（2026-10-09：入口退场后，这些性质由
//    「posting_plan 冻结号」＋ 生成器自己的串行队列与进程内已发集合保证）──────────

/** 造一个"扫码补货"的本地任务（与 `scanWriteService` 落盘的草稿同形）。 */
const seedPostingTask = async (store, taskId = 'task_freeze') => store.create({
  task_id: taskId,
  kind: 'scan_replenish',
  status: 'posting',
  draft: {
    is_batch: true,
    operator_open_id: 'ou_user_1',
    supplier_record_id: 'sup_1',
    items: [{
      product_record_id: 'prod_1', item_no: '8088', color: '黑色',
      size: 36, quantity: 2, behavior_record_id: 'beh_1',
    }],
  },
});


test('①c 报货计划取号：用本批供应商名做前缀', async () => {
  const gateway = makeGateway({
    purchaseOrderBatch: [],
    supplier: [{ record_id: 'sup_1', fields: { [V1_BITABLE_SCHEMA.tables.supplier.fields.name]: '七匹狼吉祥鸟' } }],
  });
  const { service, store } = makeService({ gateway, now: () => new Date('2026-10-07T02:00:00Z') });
  const task = await seedPostingTask(store, 'task_supplier_prefix');
  assert.equal(await service.resolveSupplierName('sup_1'), '七匹狼吉祥鸟');
  const plan = await service.ensurePostingPlan('task_supplier_prefix', task);
  assert.equal(plan.batch_no, '七匹狼吉祥鸟-20261007-0001');
});

test('⑤ 重投不换号：posting_plan 冻结批次号，ensurePostingPlan 跑两次拿到同一个号', async () => {
  const gateway = makeGateway({ purchaseOrderBatch: [] });
  const { service, store } = makeService({ gateway, now: () => new Date('2026-10-07T02:00:00Z') });
  const task = await seedPostingTask(store, 'task_freeze');
  const first = await service.ensurePostingPlan('task_freeze', task);
  // 重试（本地已经落盘）：拿回**同一份**计划，号不变、也不再多取一个号。
  const second = await service.ensurePostingPlan('task_freeze', await store.get('task_freeze'));
  assert.equal(first.batch_no, '未标注-20261007-0001');
  assert.equal(second.batch_no, first.batch_no, '重试不许换号');
  assert.deepEqual(second.items.map((item) => item.request_key), first.items.map((item) => item.request_key));
});

test('⑤ 表里还没落库时，本进程已发序号也参与 max+1', async () => {
  const gateway = makeGateway({ purchaseOrderBatch: [] });
  const generator = new PurchaseBatchNoGenerator({
    gateway, now: () => new Date('2026-10-07T02:00:00Z'), settings: resolvePurchaseBatchNoConfig({}),
  });
  const first = await generator.next();
  const second = await generator.next();
  assert.equal(first.batchNo, '未标注-20261007-0001');
  assert.equal(second.batchNo, '未标注-20261007-0002', '同一个号绝不发第二遍');
  assert.equal(second.attempts, 1, '序号已递增，不需要 collision 重算');
});

test('⑥ 并发不重号：runExclusive 串行算号，两包各拿一个号', async () => {
  const gateway = makeGateway({ purchaseOrderBatch: [] });
  const generator = new PurchaseBatchNoGenerator({
    gateway, now: () => new Date('2026-10-07T02:00:00Z'), settings: resolvePurchaseBatchNoConfig({}),
  });
  // 两包**同时**进来（不 await 第一包）：串行队列保证它们不读到同一个 max。
  const numbers = await Promise.all([
    generator.runExclusive(() => generator.next()),
    generator.runExclusive(() => generator.next()),
  ]);
  const values = numbers.map((item) => item.batchNo).sort();
  assert.deepEqual(values, ['未标注-20261007-0001', '未标注-20261007-0002']);
});

test('⑤ 撞号时记一条可 grep 的 purchase.batch_no.collision（排查用）', async () => {
  const gateway = makeGateway({ purchaseOrderBatch: [] });
  const generator = new PurchaseBatchNoGenerator({
    gateway, now: () => new Date('2026-10-07T02:00:00Z'), settings: resolvePurchaseBatchNoConfig({}),
  });
  const lines = [];
  const originalWarn = console.warn;
  console.warn = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    // 模拟串行被绕过：已发集合里有号，但表里还没有、序号集合里也没有。
    generator.assigned.add('未标注-20261007-0001');
    await generator.next();
  } finally {
    console.warn = originalWarn;
  }
  assert.ok(lines.some((line) => line.includes('purchase.batch_no.collision')),
    `撞号必须留下可 grep 的日志，实际：${lines.join(' | ')}`);
});


