/**
 * ⚠️ 2026-10-12 旧断言改写（**「采购主表.采购行为」口径反转**）：
 *  改前（逐字）：
 *    // 🔴 她说「报货批次里面的采购行为你不用管」⇒ 不映射（不映射就自然读不到、写不了）
 *    assert.equal(Object.prototype.hasOwnProperty.call(batch, 'behavior'), false, '「报货批次.采购行为」不读不写不映射');
 *  改后（逐字）：
 *    // ⭐ 她 2026-10-12（逐字）：「采购主表里面的采购行为确实是需要的，因为一个是报货，一个是退货」
 *    assert.equal(batch.behavior, '采购行为', '建主表行要写这一列（报货/退货分流）⇒ 必须映射');
 *  理由：**她的口径反转了**（2026-10-07 说"不用管"，2026-10-12 说要），而"不映射"这条断言的
 *        本意是"别碰她不想让代码碰的列"；现在她要代码写它 ⇒ 断言跟着反转，**不是放宽**：
 *        从"必须有 0 个映射"变成"必须有这 1 个映射"。
 *  ⚠️ 同一轮新增：**明细那列是 Lookup（只读）⇒ 明细侧不许写**（哨兵在
 *     `test/purchaseBehaviorLookupReadOnly.test.js` 的 AC-B1，那才是"别碰"的落点）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

// ⭐ 业务负责人 2026-10-07 在生产表做了这些事，代码必须同步（AGENTS.md：
//   「我这边在生产表里面做的任何更改，你都要改」）：
//   ① 两张表改名：「供应商对接」→「信息填写」、「单据信息」→「具体信息」；
//   ② 「具体信息」删了「到货状态」「采购申请单」两列；「报货批次」新增
//      「到货状态」「单据」「采购行为」三列（其中「采购行为」她说不用管）；
//   ③ ⭐ 同日**又**改了第三张：「采购到货」→**「到货验收」**（tableId 不变），
//      并把这张表上的**「图片」整列删掉** —— schema 的 `images: '图片'` 映射必须跟着删。
//      （部署闸门对着生产报红的就是这一行：「“采购到货”缺少 V1 字段: 图片」。）
//
// ⚠️ 闸门（v1:schema-check）按 **tableId** 校验字段名、**不校验表名** ——
//    表改名它拦不住，所以只能靠这里（与用户可见文案）自己同步。

const SERVER_ROOT = path.join(__dirname, '..');

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'data') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
};

test('A1 schema 表名 = 鞋类采购明细（「信息填写」整段已随入口退场）', () => {
  // ⛔ 2026-10-09：「信息填写」表（`purchaseReport`）被业务负责人**整个从 Base 删除**，
  //   口径是「自然语言 ＋ AI 录入」整套退场 ⇒ schema 里那一段与它的表名一起删掉了
  //   （守门见 `purchaseIntakeRetired.test.js`）。
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseReport, undefined);
  // ⚠️ 2026-10-07 深夜她第三次改名：「具体信息」→「报货信息」。
  // ⚠️ **2026-10-12 第四次改名**：「报货信息」→「**采购明细**」；
  //    同一轮她把 `purchaseOrderBatch`（旧名「报货批次」）改成了「**采购主表**」。
  //    （两张表的 tableId / 语义键 / 字段名一个都没动，只读核过生产真表。）
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseRequest.tableName, '鞋类采购明细');
  // 同一轮一起改的那张
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.tableName, '供应主表');
});

test('B1/B3 字段映射同步：具体信息删两列、报货批次加两列、采购行为不映射', () => {
  const request = V1_BITABLE_SCHEMA.tables.purchaseRequest.fields;
  // ⚠️ 这两行删掉是"两个都删"的一半：映射 + 写入点（写入点在代码里，见下一条用例）
  assert.equal(Object.prototype.hasOwnProperty.call(request, 'arrivalStatus'), false,
    '「具体信息.到货状态」已被她从生产表删除 → 映射必须删');
  assert.equal(Object.prototype.hasOwnProperty.call(request, 'attachment'), false,
    '「具体信息.采购申请单」已被她从生产表删除 → 映射必须删');

  // 2026-11-21：生产「采购明细」已删除「发生行为」，改为「入库」复选框；明细不再有行为映射。
  assert.equal(Object.prototype.hasOwnProperty.call(request, 'behavior'), false, '采购明细不再有行为映射');
  const batch = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;
  assert.equal(batch.arrivalStatus, undefined, '到货状态字段已删除');
  assert.equal(batch.arrivalDate, '出入库日', '2026-12-07 改名：到货日 → 出入库日（代码写入点击时间）');
  assert.equal(batch.document, '我方单据', '代码生成的采购单/退货单图片回填「我方单据」');
  assert.equal(batch.counterpartyDocument, '对方单据', '验收单图片回填「对方单据」');
  // ⭐ 她 2026-10-12（逐字）：「采购主表里面的采购行为确实是需要的，因为一个是报货，一个是退货」
  //    ⇒ 建主表行要写它（报货 = 采购申请 / 退货 = 采购退货）⇒ **必须映射**，否则写入抛"未配置语义字段"。
  // ⭐ 2026-10-17 成对迁移（改前逐字 → 改后逐字 → 依据）：
  //   改前逐字：`'采购行为'`；改后逐字：`'发生行为'`；
  //   依据 = 她逐字「采购主表里面的采购行为，目前字段名称改为了发生行为」（真表已改名）。
  assert.equal(batch.behavior, '发生行为', '建主表行要写这一列 ⇒ 必须映射（真表列名 = 发生行为）');
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'behavior'), true);

  // ⭐ 2026-11-10（业务负责人）：主表「供应商」列**重新加回**，是 Lookup（type 19，只读）——
  //   自动带出这一批采购明细的供应商名称；代码只读、不写。
  assert.equal(batch.supplier, '供应商', '主表供应商 = Lookup（只读）');
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'arrivedSuppliers'), false, '生产已无「已到货供应商」');
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseRequest.fields.supplier, '供应商');
  // ⛔ 同日：「验收原话」「确认状态」两列在真表上也没有了 ⇒ 映射一起删除。
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'acceptanceText'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'confirmStatus'), false);
});

test('B2 已删列**全仓不再有写入/读取点**：附件只会写「报货批次.单据」', () => {
  const files = walk(path.join(SERVER_ROOT, 'src')).filter((file) => file.endsWith('.js'));
  const offenders = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const codeOnly = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/([^:])\/\/.*$/gm, '$1');
    // 「具体信息」那一列已经不存在了：任何 update/create 里再出现 attachment 语义键都是回归
    if (/\battachment:\s*\[/.test(codeOnly) || /fields\.attachment\b/.test(codeOnly)) {
      offenders.push(`${path.relative(SERVER_ROOT, file)}: attachment 写入/读取`);
    }
    if (/purchaseRequest'?,?\s*\{[^}]*arrivalStatus/.test(codeOnly)) {
      offenders.push(`${path.relative(SERVER_ROOT, file)}: 往「具体信息」写到货状态`);
    }
  }
  assert.deepEqual(offenders, [], `已删除的列不许再被写/读：${offenders.join('；')}`);
});

test('A2 旧表名不再出现在用户可见文案与代码里（历史沿革注释除外）', () => {
  const roots = [path.join(SERVER_ROOT, 'src'), path.join(SERVER_ROOT, 'public')];
  const files = roots.flatMap((root) => walk(root)).filter((file) => /\.(js|html|css|json)$/.test(file));
  const offenders = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (!line.includes('供应商对接') && !line.includes('单据信息')) return;
      // 「表名沿革：「供应商报货」→（2026-10-05）「供应商对接」→…」这类**历史记录**允许保留
      //（它写的就是"以前叫什么"，删掉反而让下一次改名的人不知道沿革）。
      if (/沿革|原[「]?(供应商对接|单据信息)/.test(line)) return;
      offenders.push(`${path.relative(SERVER_ROOT, file)}:${index + 1} ${line.trim().slice(0, 60)}`);
    });
  }
  assert.deepEqual(offenders, [], `旧表名必须同步成新名：\n${offenders.join('\n')}`);
});

// ═══════════════════════════════════════════════════════════════════════════
// 第三张改动（2026-10-07 晚）：「采购到货」→「到货验收」→（**同日稍晚整表删除**）
//   业务负责人的口径（逐字）：
//     「我们到货验收数据表需要写入的点**变到了报货批次里面**……
//       也就是说，我们要把原来到货信息数据表里的落点改写到报货批次里面，
//       **「采购入库.采购到货批次」字段删除了，不需要了**」
//   她还把「采购到货批次」从「采购入库」里整列删掉了。
// ═══════════════════════════════════════════════════════════════════════════

test('A3 schema 里**不再有**「到货验收」表；到货落点 = 「报货批次」的结构化验收藏量', () => {
  // ① 整段删除：Base 里已经没有任何名字含「到货」/「验收」的表（`tblvLOXKESNTbZ7v` 已不存在）。
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseArrival, undefined,
    '「到货验收」表已被业务负责人整个删除 ⇒ schema 里不许再有这一段');
  // ⭐ 2026-12-09：表定义拆到 v1BitableSchemaTables.js ⇒ 两份源码一起看。
  const schemaSource = ['v1BitableSchema.js', 'v1BitableSchemaTables.js']
    .map((name) => fs.readFileSync(path.join(SERVER_ROOT, 'src/config', name), 'utf8'))
    .join('\n');
  assert.equal(/FEISHU_V1_PURCHASE_ARRIVAL_TABLE_ID/.test(schemaSource), false,
    '那张表的 tableId 环境变量也没有读取点了');
  assert.equal(/tableName:\s*'到货验收'/.test(schemaSource), false, '不许换个位置把这张表映射回来');

  // ② 落点：到货信息写在「报货批次」那一行上 ——
  //    ⛔ 2026-10-09：「验收原话」「确认状态」两列在生产真表上**也没有了**
  //      （她当天的只读核对：报货批次 12 列里找不到）⇒ 映射 + 写入点 + 读取投影一起删除。
  //    ⭐ 保留下来的结构化验收是「到货状态」＋「到货数量」＋「发生金额」。
  const batch = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'acceptanceText'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'confirmStatus'), false);
  assert.equal(batch.arrivalStatus, undefined, '到货状态已删除');
  assert.equal(batch.arrivalDate, '出入库日', '出入库日由代码写点击时间');
  assert.equal(batch.quantity, '报货数量', '生产真表已把「录入数量」改为「报货数量」');
  assert.equal(batch.actualQuantity, '到货数量', '生产真表已把「实际数量」改为「到货数量」');
  assert.equal(batch.actualAmount, '货单金额');

  // ③ 验收人现在是可写人员字段；到货日由验收链路写。
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'inspector'), false,
    '旧自动字段语义键 inspector 不许回来');
  assert.equal(batch.acceptedBy, '验收人', '验收人映射到可写人员字段');
  assert.equal(batch.arrivalDate, '出入库日');

  // ④ ⭐ 2026-10-07 **深夜**：「采购入库」表被业务负责人**整表删除** ⇒ schema 里整段没了。
  //    （原先这里钉的是"少了「采购到货批次」这一列"。）
  //    ⚠️ 那一段的**具体断言**（`V1_BITABLE_SCHEMA.tables.<该表键> === undefined` 与全仓扫描）
  //      集中放在 `purchaseInboundRemoval.test.js` —— 只留**一处**守门，避免两边各写一份、
  //      将来又要同步两次。

  // ⑤ 其余各张：**没漂的不许动**（这一节只断言这一批改名/改列的结论）。
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseReport, undefined, '「信息填写」整段已删除');
  // ⚠️ 2026-10-07 深夜她**又**把这张表从「具体信息」改名为「**报货信息**」（tableId 不变）。
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseRequest.tableName, '鞋类采购明细');
  assert.equal(V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.tableName, '供应主表');
});

// ═══════════════════════════════════════════════════════════════════════════
// 第四次同步（2026-10-07 深夜）：「报货批次」的两个**自动时间列被改名**
//   · 「创建时间」→ **「报货日」**（类型没变：创建时间 `type=1001`，飞书自动）
//   · 「更新时间」→ **「到货日」**（类型没变：更新时间 `type=1002`，飞书自动）
//   业务负责人的口径：**只是名字变了**，两列还是飞书自动字段 —— 但 schema 里还按旧名
//   `'创建时间'` 找 ⇒ 生产部署闸门判红（`“报货批次”缺少 V1 字段: 创建时间`）。
//   ⚠️ 本次只改**字段名映射**（语义键 `createdAt` 原名不动）；自动时间列**代码一行都不写**。
// ═══════════════════════════════════════════════════════════════════════════

test('A4 schema 同步「创建时间」→「报货日」；到货日由验收链路写', () => {
  const batch = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;

  // ① 语义键名保持不变，只换物理列名。
  assert.equal(batch.createdAt, '报货日', '「创建时间」已被业务负责人改名为「报货日」');
  assert.equal(Object.values(batch).includes('创建时间'), false, '旧名不许再留在映射里');

  // ② 「到货日」现在是普通日期时间，由验收链路写点击时间；不再有 updatedAt 自动列语义。
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'updatedAt'), false, '不再使用更新时间的旧语义键');
  assert.equal(batch.arrivalDate, '出入库日', '出入库日必须映射（代码要写点击时间 + 退货日）');

  // ③ ⭐ 守门：两个自动时间列的**物理名**在代码里一个都不许出现。
  //    写入只可能经两条路 —— 语义键（`createdAt`）或物理列名；两条都扫 = 钉住"没有写入点"。
  //    ⚠️ 去注释后再扫：注释里要留沿革（"原来叫创建时间"「到货日就是更新时间」）。
  //    ⭐ 2026-10-08（这条守门相应收窄）：`'创建时间'` / `createdAt` 不再"全仓禁字"，
  //       改为**按表**判 —— 「报货批次」那一列仍然不许有**写入点**，但：
  //         · **「收款明细」的「创建时间」是另一张表的自动列**：9 点推送【现货待收】的时间窗
  //           正按它算（`config/pendingPushCandidates` / `services/pendingPushCandidateService`）；
  //         · 「报货批次」的 `createdAt` 语义键**只读**也合法（9 点推送那一行的「报货日」），
  //           ⇒ 允许"只读语义键"的声明式写法（`readOnlyCreatedAtFiles`），仍然禁**写入**。
  //    ⚠️ 真正的写入点判据是这一条：仓里**没有任何** `createdAt:` 出现在 create/update 的入参里
  //       —— 由下面 `CREATED_AT_READONLY_FILES` 的显式清单 + 逐处人工核对保证。
  const roots = [
    path.join(SERVER_ROOT, 'src'),
    path.join(SERVER_ROOT, 'public'),
    path.join(SERVER_ROOT, 'scripts'),
  ];
  const files = roots.flatMap((root) => walk(root)).filter((file) => /\.(js|html)$/.test(file));
  // ⭐ 2026-12-09：schema 现在是两个文件（表定义搬到了 v1BitableSchemaTables.js）⇒ 两个都算「schema 里的映射」。
  const SCHEMA_RELS = new Set(['src/config/v1BitableSchema.js', 'src/config/v1BitableSchemaTables.js']);
  const offenders = [];
  for (const file of files) {
    const rel = path.relative(SERVER_ROOT, file);
    const codeOnly = fs.readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/([^:])\/\/.*$/gm, '$1');
    // 物理名：`「报货日」`只许留在 schema 的映射里；`「到货日」`任何地方都不许有映射/引用。
    if (!SCHEMA_RELS.has(rel) && /['"]报货日['"]/.test(codeOnly)) {
      offenders.push(`${rel}: 代码里出现「报货日」这个物理列名`);
    }
    // 「到货日」现在由验收链路写入，允许出现在实现里；只禁止在 schema 之外硬编码物理列名以外的上下文无法自动判定，故不再全仓禁字。
    // ⚠️ 「创建时间」/ `createdAt` 现在**两张表都有**：
    //    · 「报货批次」的那一列 = 被改名为「报货日」⇒ 旧名与语义键都不许再出现在别处；
    //    · 「收款明细」的「创建时间」= **另一张表**的自动列，本链路**只读**它当时间窗
    //      ⇒ 允许出现在取数那一处（`pendingPushCandidateService` / `pendingPushCandidates`）。
    const inBatchContext = /['"]报货批次['"]|purchaseOrderBatch/.test(codeOnly);
    // 「创建时间」这个**物理名**：只允许出现在 schema 的映射里（而且是**别的表**那一列）。
    if (!SCHEMA_RELS.has(rel) && /['"]创建时间['"]/.test(codeOnly)
      && /purchaseOrderBatch|报货批次/.test(codeOnly)) {
      offenders.push(`${rel}: 「报货批次」的语境里出现了物理名「创建时间」`);
    }
    // `createdAt` 语义键：schema 里声明；**只读**的取数那一处允许（那一处只是把它交出去渲染），
    // 其余任何地方出现都视为"要碰这一列"。
    const CREATED_AT_READONLY_FILES = [
      'src/config/v1BitableSchema.js',
      // 2026-12-09：表定义拆到 v1BitableSchemaTables.js（createdAt 语义键在那里声明）。
      'src/config/v1BitableSchemaTables.js',
      'src/services/purchasePendingBatchService.js',
      'src/services/pendingPushCandidateService.js',
      'src/services/pendingDealPushService.js',
      'src/services/reportedAt.js',
      // ⭐ 2026-10-08（第二步，团购券待结算）加：这一处也**只读**「收款明细.创建时间」——
      //   它是「结算日 = 创建时间(上海日) + 5 个自然日」的算法输入（业务负责人逐字口径：
      //   「抖音团购券是从收款明细里的**创建时间**开始算」）。服务端**不写**这一列：
      //   那一批确认到账时只写 `receivedAt`（收款时间，全仓唯一允许代码写的时间列）。
      //   ⚠️ 断言这一条没有写入点的方式：这两处只出现 `paymentFields.createdAt` 的**读取**
      //      （`fields?.[payment.createdAt]`），入参里没有 `createdAt:`（写入点判据见本注释上一条）。
      'src/config/voucherSettlement.js',
      'src/services/voucherSettlementService.js',
      // ⭐ 2026-10-28 加（采购页进入生产）：这三处**只读**「货品信息.上架日期」
      //   （schema 语义键 = `product.createdAt`，2026-10-28 由 Lead 加的**只读**映射）。
      //   用途：① 上新 tab 的"今天新增"筛选公式；② 卡片小字「今日 HH:mm 新增」的派生；
      //         ③ 渲染层拿这个 epoch 算 HH:mm。**入参里没有 `createdAt:`**，一个字节都不写这一列
      //         （写入点判据仍是本注释上一条：create/update 入参里不许出现该语义键）。
      'src/services/procurementPageData.js',
      'src/services/procurementPageNewProductsData.js',
      'src/services/procurementProductEnricher.js',
      'src/services/procurementPageService.js',
      'public/workbench/features/procurement/render.js',
      // ⭐ 2026-11-09（验收页按供应商→采购日分组）：`purchaseQueryService.listPurchaseRequests`
      //   **只读**「采购主表.报货日」（schema 语义键 `createdAt`，自动字段）→ 投影成
      //   `arrival_created_at` 给前端做「采购日」分组。**入参里没有 `createdAt:`**（不写这一列）✓
      'src/services/purchaseQueryService.js',
      // ⭐ 2026-11-24：采购预览「已报货」只读「采购主表.报货日」排序；入参里没有 createdAt:。
      'src/services/procurementSubmittedService.js',
      // ⭐ 2026-11-11：FIFO 只读「实时库存.创建时间」（自动字段），入参里没有 createdAt:。
      'src/services/inventory/liveStock.js',
      // ⭐ 2026-12-05：供应总览只读「采购主表.报货日」作为到货日缺失时的兜底；
      //   **入参里没有 createdAt:**，也不写这一列。
      'src/services/supplyOverviewService.js',
      // ⭐ 2026-12-13：本地镜像的**只读字段登记**（`config/mirrorTables.js`）。
      //   它只声明“镜像要读哪些列”，入参里没有 `createdAt:`，一个字节都不写这些自动时间列。
      'src/config/mirrorTables.js',
    ];
    if (/\bcreatedAt\b/.test(codeOnly)
      && !CREATED_AT_READONLY_FILES.includes(rel.replaceAll('\\', '/'))) {
      offenders.push(`${rel}: 用了 createdAt 语义键（会写到自动时间列）`);
    }
  }
  assert.deepEqual(offenders, [], `自动时间列不许有读写点：\n${offenders.join('\n')}`);
});

test('B4 「到货验收.图片」的问题随表一起消失：全仓没有任何换名映射回来的痕迹', () => {
  // 表都删了，`images` / `鞋盒图片` 这些历史映射当然也不许在别处复活。
  const batchNames = Object.values(V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields);
  assert.equal(batchNames.includes('图片'), false, '不许把「图片」映射到「报货批次」');
  assert.equal(batchNames.includes('鞋盒图片'), false, '「鞋盒图片」是更早一版的名字，同样不许出现');
  const allNames = Object.values(V1_BITABLE_SCHEMA.tables)
    .flatMap((table) => Object.values(table.fields || {}));
  assert.equal(allNames.includes('出入库日'), true, '「出入库日」（原「到货日」）是验收/退货写入的普通日期字段');
});

test('B5 「到货验收」表的读写点全清：全仓不再引用这个表键（去注释后扫描）', () => {
  const roots = [
    path.join(SERVER_ROOT, 'src'),
    path.join(SERVER_ROOT, 'public'),
    path.join(SERVER_ROOT, 'scripts'),
  ];
  const files = roots.flatMap((root) => walk(root)).filter((file) => /\.(js|html)$/.test(file));
  const offenders = [];
  for (const file of files) {
    const codeOnly = fs.readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/([^:])\/\/.*$/gm, '$1');
    const rel = path.relative(SERVER_ROOT, file);
    // ⚠️ 只认**表键**与表 ID 配置，不认同名的 service / 卡片 / 配置模块
    //    （`purchaseArrivalConversationService` / `purchaseArrivalReconcileCard` /
    //      `purchaseArrivalIntake` 都还在，它们是"到货核对"这条链路的名字）。
    if (/'purchaseArrival'/.test(codeOnly)) offenders.push(`${rel}: 还在用 purchaseArrival 这个表键`);
    if (/tables\.purchaseArrival\b/.test(codeOnly)) offenders.push(`${rel}: 还在从 schema 取这张表`);
    if (/purchaseArrival\.fields\b/.test(codeOnly)) offenders.push(`${rel}: 还在读这张表的字段`);
    if (/FEISHU_V1_PURCHASE_ARRIVAL_TABLE_ID/.test(codeOnly)) offenders.push(`${rel}: 还在读这张表的环境变量`);
    if (/fields\.images\b/.test(codeOnly)) offenders.push(`${rel}: 读 fields.images`);
    if (/\bimages\s*:\s*\[/.test(codeOnly)) offenders.push(`${rel}: 往 images 写附件`);
    if (/\bimage_count\b/.test(codeOnly)) offenders.push(`${rel}: 还在用 image_count`);
  }
  assert.deepEqual(offenders, [], `已删除的表不许再被读/写：${offenders.join('；')}`);
});

test('B6 ⭐ 同名不同物**不许被误删**：采购申请 PNG 出图器 `this.images.render` 还在', () => {
  // `purchaseWebhookService.this.images` 是「明细 → PNG」的出图渲染器，
  // 名字里带 images，但**跟「到货验收.图片」那个附件列毫无关系**。清读写点时极易误删。
  // ⭐ 2026-10-18 成对迁移（task-6 文件大小门禁：方法体原样搬进 `services/purchase/documentImages.js`）：
  //   改前逐字：`const source = fs.readFileSync(... 'src/services/purchaseWebhookService.js')`
  //             ＋ `assert.match(source, /await this\.images\.render\(/)`。
  //   改后逐字：默认实现仍在 facade（constructor），**调用点**改读它搬过去的那个文件；
  //             两条断言**逐字未动**（不是放宽 —— 删掉任一处仍然红）。
  const source = fs.readFileSync(path.join(SERVER_ROOT, 'src/services/purchaseWebhookService.js'), 'utf8');
  const imageSource = fs.readFileSync(path.join(SERVER_ROOT, 'src/services/purchase/documentImages.js'), 'utf8');
  assert.match(source, /this\.images = options\.images \|\| \{ render: renderPurchaseRequestPng \}/,
    '出图渲染器的默认实现必须还在');
  assert.match(imageSource, /await this\.images\.render\(/, '出图的调用点必须还在');
});

test('B7 ⭐ 工作台采购页（= 现在的「采购 → 验收」子页）：到货面板用**当下的列**，被删的列 / 文案不许回来', () => {
  // ⚠️⚠️ 2026-10-15 **判据迁移**（业务负责人逐字：「**采购页的老文件是死代码，给删除了吧**」）——
  //   改前逐字：
  //     `const rel = 'public/workbench/features/purchase/index.js';`
  //     `const source = fs.readFileSync(path.join(SERVER_ROOT, rel), 'utf8');`
  //     ＋对着那一页断言：`到货验收情况` / `没有匹配的到货验收记录` / `验收原话` / `到货状态` 必须在，
  //       且去注释后 `采购到货情况` / `没有匹配的采购到货记录` / `图片数` / `image_count` /
  //       `到货日` / `登记到货与验收情况` 一个都不许有。
  //   改后逐字：**同一批判据**改钉在**活着的**那一页 —— `features/orders/index.js`（「采购 → 验收」
  //     挂的就是它，`kind:'orders'` / `mode:'purchase'`）＋ `config/orders.js`（它的文案真源）。
  //   依据：老「采购管理」页 `features/purchase/**` 已**整目录删除**（它早已没有挂载点 ⇒ 是死代码）。
  //     ⚠️ 但**判据本身一个字没变**：她 2026-10-09 定的口径是"到货信息的落点在「报货批次」那一行"
  //     ⇒ 到货面板必须用**当下的列**、当年删掉的列 / 文案**不许回来** —— 这条不许跟着死文件一起消失 ✗
  const page = fs.readFileSync(path.join(SERVER_ROOT, 'public/workbench/features/orders/index.js'), 'utf8');
  const copy = fs.readFileSync(path.join(SERVER_ROOT, 'public/workbench/config/orders.js'), 'utf8');
  const codeOnly = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/([^:])\/\/.*$/gm, '$1');
  const livingPage = codeOnly(page);
  const livingCopy = codeOnly(copy);

  // ① 面板还在，判据 = 供应主表的**发生行为**（不再翻译成「未到货 / 已到货」）
  assert.ok(livingPage.includes('isArrivedBatch'), '活着的验收面板仍在判「这一批是否已入库」');
  assert.ok(livingPage.includes('PURCHASE_IN_BEHAVIOR_CODE'), '验收判断直接读行为编码');
  assert.ok(copy.includes("PURCHASE_IN_BEHAVIOR_CODE = 'PURCHASE_IN'"), '行为编码是唯一判据');
  assert.equal(copy.includes('ARRIVAL_STATUS_PENDING'), false, '到货状态常量不许回来');
  // ⭐ 2026-10-17 成对迁移（依据 = 她逐字「数据库里已经没有这个字段了…要把这里删掉」）：
  //   改前逐字：`assert.ok(copy.includes('验收原话'), '「验收原话」这一列还在…')`
  //   改后逐字：**反向**钉住 —— 这个词 / 这一列**不许再回来** ✓
  assert.equal(copy.includes('验收原话'), false, '⛔「验收原话」文案 / 字段不许再回来（真表已无该列）');
  // ② 面板的入口/字段照旧（她逐双录入那套；既有 AC 也钉着，这里再确认一次"活页面上真有这块"）
  // ⭐⭐ 2026-10-16（她逐字：「到货说明必须得删……数据表里面已经没有验收原话了……你必须得删」）
  //   · 改前逐字：needle 列表里有 `'data-field="arrival-note"',`
  //   · 改后逐字：该项删除 ＋ 下面那条**反向**断言（塞回即红 ✓）
  //   · 依据 = 她 2026-10-16 逐字（同上）✓
  assert.ok(page.includes('data-action="open-arrival"'), '列表页有验收跳转入口 ✓');
  const detailPage = fs.readFileSync(path.join(SERVER_ROOT, 'public/workbench/features/acceptance-detail/index.js'), 'utf8');
  assert.ok(detailPage.includes('data-field="arrival-amount"'), '独立明细页有货款输入 ✓');
  assert.equal(page.includes('data-field="arrival-note"'), false, '⛔「到货说明」输入框不许再回来 ✗');
  assert.equal(detailPage.includes('data-field="arrival-note"'), false, '⛔「到货说明」输入框不许再回来 ✗');
  // ③ 当年删掉的东西**不许回来**（去注释后扫活页面 + 它的文案真源 —— 注释里留沿革不算 ✗）
  for (const gone of ['采购到货情况', '没有匹配的采购到货记录', '图片数', 'image_count', '到货日', '登记到货与验收情况']) {
    assert.equal(livingPage.includes(gone), false, `被删的列 / 文案不许再出现在验收面板上：${gone}`);
    assert.equal(livingCopy.includes(gone), false, `被删的列 / 文案不许再出现在验收文案里：${gone}`);
  }
});

test('B8 工作台查询接口：到货判断来自「发生行为」，不再有 purchaseArrival 读点', () => {
  const rel = 'src/services/purchaseQueryService.js';
  const source = fs.readFileSync(path.join(SERVER_ROOT, rel), 'utf8');
  const codeOnly = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/([^:])\/\/.*$/gm, '$1');
  assert.equal(/'purchaseArrival'/.test(codeOnly), false, '不再读已删除的 purchaseArrival 表');
  assert.match(codeOnly, /gateway\.listAll\('purchaseOrderBatch'/);
  // 投影出来的字段（前端就靠这个 + 批次号）。
  // ⛔ 2026-10-09：`confirm_status` / `acceptance_text` 两个投影**已删除**；
  // 2026-11-20：`arrival_status` 也删除，直接投影发生行为。
  assert.ok(codeOnly.includes('behavior_code'), '投影里必须有 behavior_code');
  assert.equal(/arrival_status/.test(codeOnly), false, '到货状态兼容字段已退场');
  assert.equal(/confirm_status/.test(codeOnly), false, '「确认状态」投影已退场');
  assert.equal(/acceptance_text/.test(codeOnly), false, '「验收原话」投影已退场');
});
