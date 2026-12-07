/**
 * ⭐ 到货落点大改（2026-10-07 晚）的验收测试。
 *
 * 业务负责人口径（逐字）：
 *   「我们到货验收数据表需要写入的点**变到了报货批次里面**。到货日这些是**多表关联的自动字段**，
 *    所以你现在要做的，就是把原本写到到货验收数据表里的字段改写到报货批次里：
 *    **1. 验收原话：改写到报货批次  2. 验收人：改写到报货批次  3. 确认状态：改到报货批次**
 *    也就是说，我们要把原来到货信息数据表里的落点改写到报货批次里面，
 *    **「采购入库.采购到货批次」字段删除了，不需要了**，你重新看下～」
 *
 * 这张文件把**改动之后的验收标准**一条条钉住（按 brief 给的六条 + 两条补充）：
 *   □ ① 到货确认之后：**批次行**上有 到货状态=已到货 ＋ 到货数量 ＋ 发生金额
 *        ⛔ 2026-10-09：「验收原话」「确认状态」两列在生产真表上**也没有了**
 *          （业务负责人的只读核对：报货批次 12 列里找不到）⇒ 它们**一个字都不写**；
 *          schema 映射、写入点（`markConfirmed`）、读取投影与单选取值契约一起退场。
 *   □ ② 不再有任何 `purchaseArrival` 的创建/更新调用（表已被她删除）
 *   □ ③ 采购入库写入**不含**「采购到货批次」
 *   □ ④ 重放 / 重试**不重复写**（批次行、采购入库、库存三者都不重复）
 *     —— 含"本地 inbound_created 丢了"那条崩溃恢复路径（回查判据换成了采购申请关联）
 *   □ ⑤ 到货核对**全链路**（12 件那种多行的）走通
 *   □ ⑥ 9 点推送不受影响（仍按「报货批次.到货状态 = 未到货」筛）
 *   □ ⑦ 不写飞书自动字段（到货日 = 更新时间、验收人 = 创建人）
 *   □ ⑧ 没有批次身份（孤儿调用）不阻塞入库
 *
 * 测试栈与 `arrivalConversation.test.js` 同一套：**真的**跑
 * `PurchaseArrivalConversationService` + `PurchaseWebhookService.confirmArrival`，
 * 只把远端（gateway / 库存 / IM）换成记录型假实现。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  PurchaseArrivalConversationService,
  taskIdForBatch,
} = require('../src/services/purchaseArrivalConversationService');
const { PurchaseWebhookService } = require('../src/services/purchaseWebhookService');
const { PurchasePendingBatchService } = require('../src/services/purchasePendingBatchService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { normalizeLinkFields } = require('./support/linkReadShape');
const { JsonTaskStore } = require('../src/infrastructure/jsonTaskStore');
const {
  ARRIVAL_CONVERSATION_ACTIONS,
  ARRIVAL_BATCH_KINDS,
} = require('../src/config/arrivalConversation');

process.env.FEISHU_V1_BITABLE_APP_TOKEN = process.env.FEISHU_V1_BITABLE_APP_TOKEN || 'test_app_token';

const table = (key) => V1_BITABLE_SCHEMA.tables[key];
const tempDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const SIZE_RECORDS = [37, 38, 39, 40].map((size) => ({ record_id: `size_${size}`, fields: { 尺码: size } }));
const sizeLink = (size) => [`size_${size}`];

const BATCH_NO = 'CGD-20261007-0001';
const BATCH_RECORD_ID = 'batch_record_1';
const PRODUCT_1 = 'prod_1';

/** 记录型 gateway：写入全部进 `writes`，断言"写了哪张表、写了什么"就靠它。 */
const makeGateway = (records = {}) => {
  const writes = [];
  const mapFields = (tableKey, semanticValues) => {
    const schema = table(tableKey);
    const out = {};
    Object.entries(semanticValues || {}).forEach(([key, value]) => {
      const fieldName = schema?.fields?.[key];
      if (!fieldName) throw new Error(`未配置语义字段: ${tableKey}.${key}`);
      if (value !== undefined) out[fieldName] = value;
    });
    return out;
  };
  return {
    writes,
    table,
    get: async (tableKey, recordId) => {
      const row = (records[tableKey] || []).find((item) => item.record_id === recordId);
      return row ? { record_id: row.record_id, fields: normalizeLinkFields(row.fields) } : null;
    },
    listAll: async (tableKey) => {
      if (tableKey === 'sizeManagement') return SIZE_RECORDS;
      if (tableKey === 'behavior' && !records.behavior) {
        return [
          { record_id: 'bhv_in', fields: { 行为名称: '入库', 行为编码: 'PURCHASE_IN', 库存方向: '增加', 是否启用: true } },
          { record_id: 'bhv_ret', fields: { 行为名称: '退货', 行为编码: 'PURCHASE_RETURN', 库存方向: '减少', 是否启用: true } },
        ];
      }
      return (records[tableKey] || []).map((row) => ({ record_id: row.record_id, fields: normalizeLinkFields(row.fields) }));
    },
    create: async (tableKey, semanticValues) => {
      const fields = mapFields(tableKey, semanticValues);
      writes.push({ op: 'create', tableKey, values: fields });
      const recordId = `new_${tableKey}_${(records[tableKey] || []).length + 1}`;
      const record = { record_id: recordId, fields };
      (records[tableKey] ||= []).push(record);
      return { recordId, record };
    },
    update: async (tableKey, recordId, semanticValues) => {
      const patch = mapFields(tableKey, semanticValues);
      writes.push({ op: 'update', tableKey, recordId, values: patch });
      const record = (records[tableKey] || []).find((item) => item.record_id === recordId);
      if (record) record.fields = { ...record.fields, ...patch };
      return record || { record_id: recordId };
    },
    delete: async (tableKey, recordId) => {
      writes.push({ op: 'delete', tableKey, recordId });
      return true;
    },
  };
};

const makeInventory = () => ({
  calls: [],
  async applyPurchase(payload) {
    this.calls.push(payload);
    return { ledgerRecordId: `led_${this.calls.length}`, liveRecordIds: [`live_${this.calls.length}`] };
  },
});

const writesTo = (gateway, tableKey) => gateway.writes.filter((item) => item.tableKey === tableKey);
const batchFields = (records) =>
  (records.purchaseOrderBatch || []).find((item) => item.record_id === BATCH_RECORD_ID)?.fields || {};

/** 两个尺码的最小批次（38 / 39，各申请 2 双）。 */
const baseRecords = () => ({
  purchaseOrderBatch: [{
    record_id: BATCH_RECORD_ID,
    // ⭐ 2026-10-18：主表「供应商」列已删 ⇒ 供应商改在采购明细的自动字段上。
    fields: { 报货批次号: BATCH_NO, 发生行为: ['bhv_report'] },
  }],
  product: [{ record_id: PRODUCT_1, fields: { 货号: 'XHB8095', 颜色: '黑' } }],
  purchaseRequest: [
    { record_id: 'req_38', fields: { 报货批次号: [BATCH_RECORD_ID], 编号: [PRODUCT_1], 尺码: sizeLink(38), 报货数量: 2, 供应商: '供应商A' } },
    { record_id: 'req_39', fields: { 报货批次号: [BATCH_RECORD_ID], 编号: [PRODUCT_1], 尺码: sizeLink(39), 报货数量: 2, 供应商: '供应商A' } },
  ],
});

const makeHarness = ({ records = baseRecords(), parseResult, inboundCreated } = {}) => {
  const gateway = makeGateway(records);
  const inventory = makeInventory();
  const store = new JsonTaskStore({ dir: tempDir('arrival-on-batch-test-'), idField: 'task_id' });
  const webhook = new PurchaseWebhookService({
    client: {}, gateway, store, inventory, images: { render: async () => Buffer.from('png') },
  });
  const service = new PurchaseArrivalConversationService({
    gateway,
    store,
        sizeReferences: webhook.getSizeReferences,
    confirmArrival: (taskId, task, operatorOpenId) => webhook.confirmArrival(taskId, task, operatorOpenId),
    markBatchArrived: (batchNo, options = {}) => webhook.orderBatches.markArrived(batchNo, {
      ...options,
      behaviorRecordId: 'bhv_in',
    }),
    replyText: async () => 'om_reply',
    replyCard: async () => 'om_card_1',
    updateCard: async () => true,
  });
  return {
    gateway, inventory, store, webhook, service, records, inboundCreated,
  };
};

const topicBatch = (overrides = {}) => ({
  batch_no: BATCH_NO,
  batch_kind: ARRIVAL_BATCH_KINDS.PURCHASE_REQUEST,
  request_ids: ['req_38', 'req_39'],
  chat_id: 'oc_test_group',
  ...overrides,
});

test('验收采购明细：一次 getBatch 读整批，缺记录才逐条回退', async () => {
  const h = makeHarness();
  let batchCalls = 0;
  let singleCalls = 0;
  h.gateway.getBatch = async (tableKey, ids, options) => {
    batchCalls += 1;
    assert.equal(tableKey, 'purchaseRequest');
    assert.ok(options?.retry, '批量读必须带关键读重试');
    return h.records.purchaseRequest.filter((row) => ids.includes(row.record_id));
  };
  h.gateway.get = async () => { singleCalls += 1; return null; };
  const rows = await h.service.readPurchaseRequestRows(['req_38', 'req_39']);
  assert.equal(rows.length, 2);
  assert.equal(batchCalls, 1, '两条明细只允许一次批量读');
  assert.equal(singleCalls, 0, '批量读齐全时不再逐条 get');
});

// ⭐⭐ 2026-10-08：「发生金额」是**必填**（业务负责人：「必须让用户填」）。
// 🔴 2026-10-16（「与 AI 分析有关的都停掉」）**判据迁移**（逐字留痕）：
//   · 删前逐字：`const arriveAndConfirm = async (harness, text = '都到了') => { await harness.service.handleTopicMessage({ batch: topicBatch(), text, messageId: 'om_1', threadId: 'omt_1', senderOpenId: 'ou_1' }); const taskId = taskIdForBatch(BATCH_NO); await seedActualAmount(harness); const result = await harness.service.handleCardAction({ action: ARRIVAL_CONVERSATION_ACTIONS.CONFIRM, draft_id: taskId }, { context: { open_message_id: 'om_card_1' } }, 'ou_1'); return { taskId, result }; };`
//   · 为什么改：那两步（`handleTopicMessage` 解析出计划 → 卡片点「是」）里**第一步已删**
//     —— 它把她的自然语言喂给模型算差异，正是"AI 解析"。而**第二步（确认入库）是保留项** ✓
//   · 迁移到哪：`confirmBatchArrival` —— **现役入口**（扫码验收 / 工作台都在用它），
//     它内部走的是**同一个** `buildPlan` + **同一个** `confirmLocked`（判据一字未动 ✗）。
//     不传 `scanLines` 时 = 「全部按申请数到货」（`{ same: true, differences: [] }`），
//     与改前那些用例的 `parseResult` **逐字同义** ✓
//   · 依据=业务负责人 2026-10-16 逐字「**都停掉，与 AI 分析有关的都停掉**」＋「**连代码一起删**」。
const AMOUNT = 12800;

/** 现役入口一次性验收（= 改前"一句话 → 点卡片「是」"两步的同义迁移）。返回 { taskId, result }。 */
const arriveAndConfirm = async (harness, { scanLines = null, acceptanceText = '都到了', batch = null } = {}) => {
  const taskId = taskIdForBatch(BATCH_NO);
  const result = await harness.service.confirmBatchArrival({
    batch: batch || topicBatch(),
    acceptanceText,
    actualAmount: AMOUNT,
    operatorOpenId: 'ou_1',
    ...(scanLines ? { scanLines } : {}),
  });
  return { taskId, result };
};

// ═══════════════════════════════════════════════════════════════════════════
// □ ① 到货确认之后：批次行上是 验收原话 ＋ 确认状态 ＋ 到货状态=已到货
// ═══════════════════════════════════════════════════════════════════════════

test('① 点「是」之后：到货信息的落点 = **「报货批次」那一行**（五个值都在、且互不冲突）', async () => {
  const harness = makeHarness({
    // 12 件那种现场：她说完差异 → 实际数按申请数算。
    parseResult: { complete: true, same: true, differences: [] },
  });
  const { result } = await arriveAndConfirm(harness, { acceptanceText: '都到了\n完毕' });

  assert.equal(result.ok, true, '验收成功（改前那一步是卡片 toast，现役入口是 ok）');
  assert.ok(harness.inventory.calls.length > 0, '应写入库');
  assert.ok(harness.inventory.calls.every((call) => call.operatorOpenId === 'ou_1'), '入库新增要带当前操作人');
  const fields = batchFields(harness.records);
  // ⛔ 2026-10-09：这两列在生产真表上已经被删掉 ⇒ **一个字都不许写**
  //   （不是"写了空值"，而是根本没进那次 values）。
  assert.equal('验收原话' in fields, false, '「验收原话」那一列已从真表删除，不许再写');
  assert.equal('确认状态' in fields, false, '「确认状态」那一列已从真表删除，不许再写');
  assert.deepEqual(fields['发生行为'], ['bhv_in'], '验收成功改为入库行为');
  assert.ok(fields['出入库日'], '到货日 = 点击验收时间');
  // ⭐⭐ 2026-10-08：「到货数量」（代码算出来的）= 申请 2 + 2；「发生金额」= 她填的整批金额。
  assert.equal(fields['到货数量'], 4, '到货数量 = plan.rows 的 actual 合计（代码算，不用她填）');
  assert.equal(fields['货单金额'], AMOUNT, '发生金额 = 她在卡片表单里填的整批金额');
  // 批次行上的「报货批次号」一个字没动。
  assert.equal(fields['报货批次号'], BATCH_NO);
});

// ═══════════════════════════════════════════════════════════════════════════
// □ ② 不再有任何 purchaseArrival 的创建/更新调用 + □ ③ 入库不含「采购到货批次」
// ═══════════════════════════════════════════════════════════════════════════

test('② 全链路一次 `purchaseArrival` 的 create/update 都没有（表已被她删除）', async () => {
  const harness = makeHarness({ parseResult: { complete: true, same: true, differences: [] } });
  await arriveAndConfirm(harness);

  assert.equal(harness.gateway.writes.some((item) => item.tableKey === 'purchaseArrival'), false,
    '不许再写「到货验收」这张表（它已经不存在了）');
  // 守门：schema 里也不许再有这个表键（真写了会在记录型 gateway 上抛「未配置语义字段」）。
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseArrival, undefined);
});

test('③ ⭐ 到货确认**不再写任何入库明细行**（那张表已被她整表删除）；库存照加', async () => {
  const harness = makeHarness({ parseResult: { complete: true, same: true, differences: [] } });
  await arriveAndConfirm(harness);

  // ⭐ 2026-10-07 深夜：「采购入库」表被业务负责人**整表删除** ⇒ 这条断言从"写了哪几列"
  //    翻成"**一条都不写**"。守门（全仓不许再出现那个表键）见 purchaseInboundRemoval.test.js ①。
  const createdTables = harness.gateway.writes
    .filter((item) => item.op === 'create').map((item) => item.tableKey);
  assert.deepEqual(createdTables, [],
    '到货确认不新建任何业务表记录（「库存流水」/「实时库存」由 InventoryService 写，这里是假实现）');
  // 但**加库存**一条都不能少：38 / 39 各一次，数量按实际数。
  assert.equal(harness.inventory.calls.length, 2, '38 / 39 各加一次库存');
  const bySize = new Map(harness.inventory.calls.map((call) => [call.size, call]));
  assert.equal(bySize.get(38).quantity, 2);
  assert.equal(bySize.get(39).quantity, 2);
  // 幂等来源 = **真实三元组**（批次记录 id ｜ 货品 ｜ 尺码）—— 传的是真值，不是编的 id。
  for (const call of harness.inventory.calls) {
    assert.equal(call.purchaseBatchRecordId, BATCH_RECORD_ID);
    assert.equal(call.purchaseBatchNo, BATCH_NO);
    assert.equal(call.productRecordId, PRODUCT_1);
    assert.equal(call.purchaseInboundRecordId, undefined, '那个键随「采购入库」表一起退场');
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// □ ④ 重放 / 重试不重复写（含"本地落盘丢了"那条崩溃恢复路径）
// ═══════════════════════════════════════════════════════════════════════════

test('④-1 重复点「是」（飞书重投）：批次行 / 库存 都不重复写', async () => {
  const harness = makeHarness({ parseResult: { complete: true, same: true, differences: [] } });
  await arriveAndConfirm(harness);

  const batchesAfterFirst = writesTo(harness.gateway, 'purchaseOrderBatch').length;

  // ⭐ 2026-10-28：重投的入口从「再点一次卡片『是』」换成**现役入口** `confirmBatchArrival`
  //   （工作台重复提交 / 扫码重复验收就是它）—— 卡片回调已随「没有旧卡片」删除；
  //   两条入口最终都走 `confirmLocked`，所以"已 posted ⇒ 一个字都不再写"这条判据一字未动。
  const replay = await harness.service.confirmBatchArrival({
    batch: topicBatch(), actualAmount: AMOUNT, operatorOpenId: 'ou_1',
  });
  assert.equal(replay.ok, true, '重投 ⇒ 如实回"已经入过库"，不报错');

  assert.equal(writesTo(harness.gateway, 'purchaseOrderBatch').length, batchesAfterFirst, '批次行不再写');
  assert.equal(harness.inventory.calls.length, 2, '库存不再加');
  assert.equal(harness.gateway.writes.filter((item) => item.op === 'create').length, 0,
    '到货确认不新建任何业务表记录');
  assert.equal('验收原话' in batchFields(harness.records), false, '那两列已被真表删除，重投也不许写');
  assert.equal('确认状态' in batchFields(harness.records), false);
  assert.equal(batchFields(harness.records)['到货数量'], 4);
});

test('④-2 崩溃恢复：本地进度丢了 → 重放仍用**同一个幂等来源**（不会变成"又加一批"）', async () => {
  // 「采购入库」表被整表删除之后，**没有**"按远端关联列回查已写过的行"这一层了
  // ⇒ 崩溃恢复靠两件东西：① 本地草稿上的 `inventory_applied`；② **库存自己那一层**——
  //    来源标识是真实三元组（批次记录 id ｜ 货品 ｜ 尺码），重放必然算出**同一个键**，
  //    于是命中同一条本地库存任务、不会重复加库存。
  //    这条用例钉的是"①丢掉的形状下②的**契约**"（传进去的来源标识一字不差）；
  //    "库里真的只加一次"那半由 `purchaseInboundRemoval.test.js` 用**真实** InventoryService 钉住。
  const harness = makeHarness({ parseResult: { complete: true, same: true, differences: [] } });
  const { taskId } = await arriveAndConfirm(harness);

  const firstCalls = harness.inventory.calls.map((call) => ({
    size: call.size,
    purchaseBatchRecordId: call.purchaseBatchRecordId,
    purchaseBatchNo: call.purchaseBatchNo,
    productRecordId: call.productRecordId,
  }));
  assert.equal(firstCalls.length, 2);

  // 抹掉本地进度 + 把任务退回"没加过库存"（模拟崩溃在"写完远端、还没落盘"之间）。
  const task = await harness.store.get(taskId);
  await harness.store.update(taskId, {
    status: 'posting',
    draft: { ...task.draft, inventory_applied: {}, inbound_created: {} },
  });

  const again = await harness.webhook.confirmArrival(taskId, await harness.store.get(taskId), 'ou_1');
  assert.equal(again.toast.type, 'success');

  const replayCalls = harness.inventory.calls.slice(firstCalls.length).map((call) => ({
    size: call.size,
    purchaseBatchRecordId: call.purchaseBatchRecordId,
    purchaseBatchNo: call.purchaseBatchNo,
    productRecordId: call.productRecordId,
  }));
  assert.deepEqual(replayCalls, firstCalls,
    '重放必须对同一（货品+尺码）算出**同一个来源标识** —— 库存那一层才认得出来"这一条已经加过了"');
  // 一个业务表都不新建（入库行没有了）。
  assert.equal(harness.gateway.writes.filter((item) => item.op === 'create').length, 0);
});

test('④-3 批次行写入本身也是幂等的：重跑写的是同一个值（不新建、不追加）', async () => {
  const harness = makeHarness({ parseResult: { complete: true, same: true, differences: [] } });
  const { taskId } = await arriveAndConfirm(harness);
  // ⚠️ 2026-10-09 起那次 update 写的是「到货数量 / 发生金额」（「验收原话」已从真表删除）。
  const acceptanceWrites = writesTo(harness.gateway, 'purchaseOrderBatch')
    .filter((item) => item.values['到货数量'] !== undefined);
  assert.equal(acceptanceWrites.length, 1, '「到货数量 / 发生金额」只写一次');

  // 再跑一次 confirmArrival（任务已经被置成 posted，直接早退 —— 连写都不发）。
  const before = writesTo(harness.gateway, 'purchaseOrderBatch').length;
  await harness.webhook.confirmArrival(taskId, await harness.store.get(taskId), 'ou_1');
  assert.equal(writesTo(harness.gateway, 'purchaseOrderBatch').length, before);
  assert.equal((harness.records.purchaseOrderBatch || []).length, 1, '批次行还是那一行');
});

// ═══════════════════════════════════════════════════════════════════════════
// □ ⑤ 到货核对全链路：12 件那种多行的
// ═══════════════════════════════════════════════════════════════════════════

test('⑤ 12 件全链路：3 行实际 0 双 → 其余 9 行**加库存**，批次行照旧落实（已到货 + 到货数量/金额）', async () => {
  const products = ['p1', 'p2', 'p3'];
  const rows = products.flatMap((productId, index) => [37, 38, 39, 40].map((size) => ({
    record_id: `req_${index}_${size}`, productId, size,
  })));
  const records = {
    purchaseOrderBatch: [{ record_id: BATCH_RECORD_ID, fields: { 报货批次号: BATCH_NO, 发生行为: ['bhv_report'] } }],
    product: products.map((id, index) => ({ record_id: id, fields: { 货号: `XHB809${index}`, 颜色: ['黑', '棕', '白'][index] } })),
    purchaseRequest: rows.map((row) => ({
      record_id: row.record_id,
      fields: { 报货批次号: [BATCH_RECORD_ID], 编号: [row.productId], 尺码: sizeLink(row.size), 报货数量: 1 },
    })),
  };
  const harness = makeHarness({ records });

  // 🔴 2026-10-16 判据迁移（逐字留痕）：
  //   · 删前逐字：`parseResult: { complete: true, same: false, differences: [
  //       { item_no: 'XHB8090', color: '黑', size: 38, type: 'less', quantity: 1 },
  //       { item_no: 'XHB8091', color: '棕', size: 39, type: 'less', quantity: 1 },
  //       { item_no: 'XHB8091', color: '棕', size: 40, type: 'less', quantity: 1 } ] }`
  //     ＋ `handleTopicMessage({ text: '8230黑色少一双38码\n93827黑色少39 40码各一双\n完毕' })`。
  //   · 为什么改：那是**模型输出 → 算差异**（AI 解析）⇒ 已删 ✗
  //   · 迁移到哪：`scanLines` = **逐码实际到货**（扫码验收那条**现役**入口）——
  //     "12 行里 3 行 0 双"用**数据**表达：只列出扫到的 9 行，没扫到的行 = 0 ✓
  //     （`buildPlan` 的 `scanLines` 分支与 `differences` 分支是**同一个函数的两条入参**，
  //       产出的 `plan.rows` 形状逐字相同 ⇒ 下面每一条断言**一字未动** ✓）
  //   · 依据=业务负责人 2026-10-16 逐字「**都停掉，与 AI 分析有关的都停掉**」＋「**连代码一起删**」。
  const notArrived = new Set(['p2|39', 'p2|40', 'p3|37']);
  const scanLines = rows
    .filter((row) => !notArrived.has(`${row.productId}|${row.size}`))
    .map((row) => ({ product_record_id: row.productId, size: row.size, quantity: 1 }));

  const { result } = await arriveAndConfirm(harness, {
    scanLines,
    batch: topicBatch({ request_ids: rows.map((row) => row.record_id) }),
  });

  assert.equal(result.ok, true, '验收成功（改前那一步是卡片 toast，现役入口是 ok）');
  // ⭐ 12 行里 3 行 0 双 → 只有 9 行加库存；**没有**任何入库明细行（那张表已被整表删除）。
  assert.equal(harness.inventory.calls.length, 9, '12 行里 3 行 0 双 → 只给 9 行加库存');
  assert.equal(harness.gateway.writes.filter((item) => item.op === 'create').length, 0,
    '到货确认不新建任何业务表记录（入库明细表整个不要了）');
  const fields = batchFields(harness.records);
  assert.equal('验收原话' in fields, false, '「验收原话」那一列已从真表删除，不许再写');
  assert.equal('确认状态' in fields, false, '「确认状态」那一列已从真表删除，不许再写');
  assert.deepEqual(fields['发生行为'], ['bhv_in']);
  assert.ok(fields['出入库日']);
  // ⭐ 2026-10-08：到货数量 = 12 行 − 3 行 0 双 = 9（0 双的行加 0 ⇒ 与库存口径一致）。
  assert.equal(fields['到货数量'], 9, '到货数量只数真的到货的那些（0 双的行不影响合计）');
  assert.equal(fields['货单金额'], AMOUNT);
  // 「报货信息」（采购申请表）一个字都没写。
  assert.deepEqual(writesTo(harness.gateway, 'purchaseRequest'), []);
});

// ═══════════════════════════════════════════════════════════════════════════
// □ ⑥ 9 点推送不受影响：仍按「报货批次.到货状态 = 未到货」筛
// ═══════════════════════════════════════════════════════════════════════════

test('⑥ 9 点推送候选：到货确认之后这一批**不再**进「未到货」候选；退货批次从来不在候选里', async () => {
  const gateway = makeGateway({
    behavior: [
      { record_id: 'bhv_order', fields: { 行为名称: '报货', 行为编码: 'PURCHASE_ORDER' } },
      { record_id: 'bhv_in', fields: { 行为名称: '入库', 行为编码: 'PURCHASE_IN' } },
      { record_id: 'bhv_ret', fields: { 行为名称: '退货', 行为编码: 'PURCHASE_RETURN' } },
    ],
    purchaseOrderBatch: [
      { record_id: 'b_pending', fields: { 报货批次号: 'BH-PENDING', 发生行为: ['bhv_order'] } },
      { record_id: 'b_arrived', fields: { 报货批次号: 'BH-ARRIVED', 发生行为: ['bhv_in'] } },
      { record_id: 'b_return', fields: { 报货批次号: 'BH-RETURN', 发生行为: ['bhv_ret'] } },
    ],
    purchaseRequest: [{ record_id: 'pr_pending', fields: { 报货批次号: ['b_pending'], 供应商: '供应商A' } }],
  });
  const service = new PurchasePendingBatchService({ gateway });

  const pending = await service.listPendingBatches();
  assert.deepEqual(pending.map((item) => item.batchNo), ['BH-PENDING'],
    '候选只有一个：发生行为不含入库（已入库/退货行都不进）');
  assert.deepEqual(pending[0].suppliers, ['供应商A']);
});

test('⑥-补 到货确认**真的会**把这一批从 9 点候选里摘掉（同一台假 Base，前后对照）', async () => {
  // ⭐ 2026-10-09：供应商改从**批次行**取（`baseRecords()` 那一行上就带着它）。
  const records = baseRecords();
  const harness = makeHarness({ records, parseResult: { complete: true, same: true, differences: [] } });
  const pending = new PurchasePendingBatchService({ gateway: harness.gateway });

  assert.deepEqual((await pending.listPendingBatches()).map((item) => item.batchNo), [BATCH_NO],
    '确认之前：这一批在「未到货」候选里');

  await arriveAndConfirm(harness);

  assert.deepEqual((await pending.listPendingBatches()).map((item) => item.batchNo), [],
    '确认之后：到货状态变「已到货」⇒ 不再进候选（9 点推送的口径一个字没动）');
});

// ═══════════════════════════════════════════════════════════════════════════
// □ ⑦ 不写飞书自动字段 · □ ⑧ 孤儿调用不阻塞
// ═══════════════════════════════════════════════════════════════════════════

test('⑦ 到货日写点击验收时间；验收人写当前操作人', async () => {
  const harness = makeHarness({ parseResult: { complete: true, same: true, differences: [] } });
  await arriveAndConfirm(harness);

  const batchWrites = writesTo(harness.gateway, 'purchaseOrderBatch');
  assert.ok(batchWrites.some((write) => write.values?.['出入库日']), '到货日必须写');
  assert.ok(batchWrites.some((write) => write.values?.['验收人']?.[0]?.id === 'ou_1'), '验收人必须写当前操作人');
});

test('⑧ 没有批次身份的孤儿调用：**不阻塞加库存**（既有能力），也不写批次行', async () => {
  const harness = makeHarness({ parseResult: { complete: true, same: true, differences: [] } });

  // 造一条"历史草稿"：batch_no / batch_record_id 都空（改动前这些用例的形状）。
  const taskId = 'arrival_orphan_1';
  await harness.store.create({
    task_id: taskId,
    status: 'awaiting_confirmation',
    draft: {
      batch_record_id: '',
      batch_no: '',
      acceptance_text: '都到了',
      operator_open_id: 'ou_1',
      requests: [{ record_id: 'req_38', fields: { 编号: [PRODUCT_1], 尺码: sizeLink(38) } }],
      actual: [{ product_record_id: PRODUCT_1, item_no: 'XHB8095', color: '黑', size: 38, quantity: 1 }],
      inventory_applied: {},
    },
  });

  const result = await harness.webhook.confirmArrival(taskId, await harness.store.get(taskId), 'ou_1');
  assert.equal(result.toast.type, 'success', '孤儿调用照常加库存（改动前就有这种形状）');
  assert.equal(harness.inventory.calls.length, 1, '库存照加一次');
  // ⚠️ 两个批次身份都空 ⇒ 来源标识退回到**到货核对任务 id**（仍是真值，不是编的）。
  assert.equal(harness.inventory.calls[0].arrivalTaskId, taskId);
  assert.equal(harness.inventory.calls[0].purchaseBatchRecordId, '');
  // 一个业务表都不新建（入库行没有了），批次行也找不到 ⇒ 只是不写到货信息。
  assert.equal(harness.gateway.writes.filter((item) => item.op === 'create').length, 0);
});

// ═══════════════════════════════════════════════════════════════════════════
// ⑨ ⭐ 采购提交按供应商拆独立批次 ⇒ 每个任务验收完成即本批完成，不再写累计值。
// ═══════════════════════════════════════════════════════════════════════════

test('⑨ 单批次验收完成直接已到货（不再比较供应商双字段）', async () => {
  const harness = makeHarness();
  const { result } = await arriveAndConfirm(harness);
  assert.equal(result.ok, true);
  assert.deepEqual(batchFields(harness.records)['发生行为'], ['bhv_in'], '本批验收完成即可入库 ✓');
  assert.ok(batchFields(harness.records)['出入库日']);
  assert.equal(batchFields(harness.records)['货单金额'], AMOUNT, '货单金额照常写 ✓');
});

test('⭐ 自定义尺码：buildPlan 把本批货品的额外尺码作为额外行带入入库计划', () => {
  const harness = makeHarness({ parseResult: { complete: true, same: true, differences: [] } });
  const rows = [
    { request_record_id: 'req_38', product_record_id: PRODUCT_1, item_no: 'A1', color: '黑色', size: 38, quantity: 2 },
    { request_record_id: 'req_39', product_record_id: PRODUCT_1, item_no: 'A1', color: '黑色', size: 39, quantity: 1 },
  ];
  const plan = harness.service.buildPlan(rows, {
    scanLines: [{ product_record_id: PRODUCT_1, size: 40, quantity: 3 }],
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.rows.map((row) => [row.size, row.actual, row.quantity, row.custom === true]), [
    [38, 0, 2, false],
    [39, 0, 1, false],
    [40, 3, 0, true],
  ]);
});

test('⭐ 自定义尺码：整条 confirmBatchArrival 链路把它带进入库，应到不把自定义量算进去', async () => {
  const harness = makeHarness();
  const { result } = await arriveAndConfirm(harness, {
    scanLines: [
      { product_record_id: PRODUCT_1, size: 38, quantity: 2 },
      { product_record_id: PRODUCT_1, size: 40, quantity: 1 },
    ],
  });
  assert.equal(result.ok, true);
  const custom = harness.inventory.calls.find((call) => Number(call.size) === 40);
  assert.ok(custom, '自定义尺码要走到库存入库 ✓');
  assert.equal(Number(custom.quantity), 1);
  assert.equal(batchFields(harness.records)['到货数量'], 3, '到货数量 = 原申请实到 2 + 自定义 1 ✓');
});
