'use strict';

/**
 * ⭐⭐ 2026-10-16（Lead 放行："把建议 ① 建成真用例"）—— **落点哨兵**
 *
 * 起因（写在文件里当范例 ✗）：「**到货说明**」那个输入框当时**收了值、代码里没有任何落点** ✗ ——
 *   它一路走到 `purchaseArrivalConversationService` 的草稿，而「验收原话」**那一列 2026-10-09 已被她从真表删掉**
 *   ⇒ **写进一个不存在的东西**，而且**没人发现**，直到她追问 ✓
 *   ⭐ **它当时会在这里红**：提交键在、可**落点列在 schema 里根本不存在** ⇒ 红 ✓（现在整条已删：#651 ✓）
 *
 * 本哨兵钉**四跳链**（工作台每个提交键）：① 前端真的发出去 → ② 路由真的读到 → ③ 服务真的消费 →
 *   ④ **落到某表某列**（该列在 `V1_BITABLE_SCHEMA` 里真的存在）⇒ **任一环断了就红** ✓
 * ⇒ ⭐ **新增输入若说不出"落在哪张表哪一列"** ⇒ **必须红** ✗（`PENDING_LANDING` 也不收 ✓）
 *
 * 🔴 只读：**不改 `server/src/**` 一个字** ✓
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { PRODUCT_FEATURE_DIMENSIONS, PRODUCT_FEATURE_TAG_FIELD } = require('../src/config/productFeatures');

const FEATURE_DIR = 'public/workbench/features';

/** 前端实际发出的每一次 POST（`api.post(<目标>, …)`）—— 从源码取，**不靠人肉维护** ✓ */
const submittedTargets = () => {
  const out = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.js')) {
        for (const m of read(rel).matchAll(/api\.post\(\s*([^,\n]+)/g)) out.add(m[1].trim());
      }
    }
  };
  walk(FEATURE_DIR);
  return [...out].sort();
};

/** ⭐ 已核的四跳链（每条都真核过 ✓）；`landing` = [表语义键, 列语义键]，断言该列真的在 schema 里 ✓ */
const CHAINS = Object.freeze({
  // ⭐ 2026-11-10（业务负责人）：数据配置页「同步存量样例图」按钮 = 存量写入。
  //   落点核过：只写「货品信息.已同步云盘」这一个复选框列（样例图本身进云盘文件，不是表列）。
  // ⭐ 2026-11-10：数据配置页「同步团购券数据」按钮 → 写回「团购券管理」的券目录字段。
  // 2026-11-21：销售 tab「每日现金」的期初金额 / 拿走金额。
  SALES_DAILY_CASH_API: {
    fe: 'features/sales-daily-cash/index.js', feKey: 'api.post(SALES_DAILY_CASH_API',
    route: 'src/routes/workbench/sales.js', routeKey: /router\.post\('\/sales\/daily-cash'/,
    service: 'src/services/salesDailyCashService.js', serviceKey: /gateway\.create\('salesSummary'/,
    landing: [
      ['salesSummary', 'openingCash'],
      ['salesSummary', 'withdrawalCash'],
    ],
  },

  // 2026-11-28：销售「确认单」整单更正 —— 原地改明细 / 收款 / 主表 / 库存流水。
  // 2026-11-29：客户往来「客户姓名保存」—— 异步 job，落点仍是客户资金往来.客户。
  'A.customer(recordId)': {
    fe: 'features/domains/customerFunds.js', feKey: 'api.post(A.customer(recordId)',
    route: 'src/routes/workbench/customerFunds.js', routeKey: /router\.post\('\/customer-funds\/:recordId\/customer'/,
    service: 'src/services/customerFundsAsyncService.js', serviceKey: /fundsService\.updateCustomer/,
    landing: [['customerFunds', 'customer'], ['customerFunds', 'contact']],
  },

  'SALES_CORRECTION_API.save': {
    fe: 'features/sales-confirm/index.js', feKey: 'api.post(SALES_CORRECTION_API.save',
    route: 'src/routes/workbench/salesCorrection.js', routeKey: /router\.post\('\/sales\/corrections'/,
    service: 'src/services/salesCorrectionService.js', serviceKey: /gateway\.update\('salesDetail'/,
    landing: [
      ['salesDetail', 'size'], ['salesDetail', 'actualAmount'], ['salesDetail', 'tradeType'],
      ['paymentRecord', 'method'], ['paymentRecord', 'amount'],
      ['salesEntry', 'totalAmount'], ['salesEntry', 'gift'], ['salesEntry', 'accessory'], ['salesEntry', 'accessoryAmount'],
      ['inventoryLedger', 'size'],
    ],
  },

  'DATA_CONFIG_API.voucherCatalogSync': {
    fe: 'features/domains/dataConfigAction.js', feKey: 'api.post(DATA_CONFIG_API.voucherCatalogSync',
    route: 'src/routes/workbench/douyin.js', routeKey: /router\.post\('\/douyin\/voucher-catalog-sync'/,
    service: 'src/services/douyin/voucherCatalogSync.js', serviceKey: /gateway\.update\('groupBuyVoucher'/,
    landing: [['groupBuyVoucher', 'name'], ['groupBuyVoucher', 'purchasePrice'], ['groupBuyVoucher', 'faceValue'],
      ['groupBuyVoucher', 'status'], ['groupBuyVoucher', 'externalId'], ['groupBuyVoucher', 'listedAt'],
      ['groupBuyVoucher', 'delistedAt']],
  },

  'PRODUCT_FEATURES_API.add(key)': {
    fe: 'features/domains/productFeatureConfig.js', feKey: 'PRODUCT_FEATURES_API.add(key)',
    route: 'src/routes/workbench/products.js', routeKey: /router\.post\('\/products\/features\/:key\/tags'/,
    service: 'src/services/productFeatureTagService.js', serviceKey: /createRecordInTable\(/,
    externalLanding: PRODUCT_FEATURE_DIMENSIONS.map((item) => ({ tableName: item.tableName, column: PRODUCT_FEATURE_TAG_FIELD })),
  },

  // ⭐ 2026-12-03：采购「整批删除」—— 不是"写某列"，而是**整行删除**两张表：
  //   采购明细（多条）+ 供应主表（那一行）。所以落点用 externalLanding 说清，不假装写列。
  'config.endpoints.remove': {
    fe: 'features/procurement/api.js', feKey: 'api.post(config.endpoints.remove',
    route: 'src/routes/workbench/procurementDelete.js', routeKey: /router\.post\(config\.endpoints\.remove/,
    service: 'src/services/procurementDeleteService.js', serviceKey: /gateway\.deleteBatch\('purchaseRequest'/,
    externalLanding: [{ tableName: '供应主表 + 采购明细（整行删除，不写列）', column: '报货状态的本人批次：先删明细、再删主表' }],
  },

  'config.endpoints.draft': {
    fe: 'features/procurement/api.js', feKey: 'api.post(config.endpoints.draft',
    route: 'src/routes/workbench/procurementDraft.js', routeKey: /router\.post\('\/procurement\/draft'/,
    service: 'src/services/procurementDraftService.js', serviceKey: /taskStore\.(create|update)/,
    externalLanding: [{ tableName: '本地采购草稿 JSON（data/procurement_drafts）', column: 'snapshot / saved_at' }],
  },

  'T.api': {
    fe: 'features/accessory-sale/index.js', feKey: 'api.post(T.api',
    route: 'src/routes/workbench/accessorySales.js', routeKey: /router\.post\('\/accessory-sales'/,
    service: 'src/services/accessorySaleOrderService.js', serviceKey: /gateway\.create\('paymentRecord'[\s\S]*gateway\.createBatch\('accessorySale'/,
    landing: [
      ['paymentRecord', 'receiptId'], ['paymentRecord', 'amount'], ['paymentRecord', 'method'],
      ['paymentRecord', 'status'], ['paymentRecord', 'receivedAt'], ['paymentRecord', 'tradeDirection'],
      ['accessorySale', 'orderNo'], ['accessorySale', 'item'], ['accessorySale', 'quantity'],
      ['accessorySale', 'payment'], ['accessorySale', 'operator'],
    ],
  },

  'API.create': {
    fe: 'features/domains/accessoryConfig.js', feKey: 'api.post(API.create',
    route: 'src/routes/workbench/accessoryConfig.js', routeKey: /router\.post\('\/products\/accessories'/,
    service: 'src/services/accessoryConfigService.js', serviceKey: /gateway\.create\('accessory'/,
    landing: [['accessory', 'name'], ['accessory', 'price'],
      ['accessory', 'cost'], ['accessory', 'stockQuantity'], ['accessory', 'isGift']],
  },

  'T.api.attendance': {
    fe: 'features/domains/staff.js', feKey: 'api.post(T.api.attendance',
    route: 'src/routes/workbench/staff.js', routeKey: /router\.post\('\/attendance'/,
    service: 'src/routes/workbench/staff.js', serviceKey: /gateway\.create\('attendance'/,
    landing: [
      ['attendance', 'date'], ['attendance', 'startAt'], ['attendance', 'endAt'],
      ['attendance', 'hours'], ['attendance', 'staff'], ['attendance', 'staffUser'],
    ],
  },

  'T.api.clockIn': {
    fe: 'features/domains/staff.js', feKey: 'api.post(T.api.clockIn',
    route: 'src/routes/workbench/staff.js', routeKey: /router\.post\('\/attendance\/clock-in'/,
    service: 'src/routes/workbench/staff.js', serviceKey: /gateway\.create\('attendance'/,
    landing: [
      ['attendance', 'date'], ['attendance', 'startAt'], ['attendance', 'staff'], ['attendance', 'staffUser'],
    ],
  },

  'T.api.notWorking': {
    fe: 'features/domains/attendancePrompt.js', feKey: 'api.post(T.api.notWorking',
    route: 'src/routes/workbench/staff.js', routeKey: /router\.post\('\/attendance\/not-working'/,
    service: 'src/routes/workbench/staff.js', serviceKey: /gateway\.create\('attendance'/,
    landing: [
      ['attendance', 'date'], ['attendance', 'startAt'], ['attendance', 'endAt'],
      ['attendance', 'hours'], ['attendance', 'staff'], ['attendance', 'staffUser'],
    ],
  },

  'T.api.settlements': {
    fe: 'features/domains/salary.js', feKey: 'api.post(T.api.settlements',
    route: 'src/routes/workbench/salary.js', routeKey: /router\.post\('\/settlements'/,
    service: 'src/services/salarySettlementService.js', serviceKey: /gateway\.create\('salarySettlement'/,
    landing: [
      ['salarySettlement', 'settlementDate'], ['salarySettlement', 'periodStart'],
      ['salarySettlement', 'periodEnd'], ['salarySettlement', 'grossAmount'],
      ['salarySettlement', 'nextPayDate'], ['salarySettlement', 'staff'],
      ['salarySettlement', 'deduction'], ['salarySettlement', 'netAmount'],
      ['salarySettlement', 'deductionNote'],
    ],
  },

  'T.api.clockOut': {
    fe: 'features/domains/staff.js', feKey: 'api.post(T.api.clockOut',
    route: 'src/routes/workbench/staff.js', routeKey: /router\.post\('\/attendance\/clock-out'/,
    service: 'src/routes/workbench/staff.js', serviceKey: /gateway\.update\('attendance'/,
    landing: [['attendance', 'endAt'], ['attendance', 'hours']],
  },

  'DATA_CONFIG_API.sampleImageSync': {
    fe: 'features/domains/dataConfigAction.js', feKey: 'api.post(DATA_CONFIG_API.sampleImageSync',
    route: 'src/routes/workbench/dataConfig.js', routeKey: /router\.post\('\/data-config\/sample-image-sync'/,
    service: 'src/services/sampleImageBackfillService.js', serviceKey: /driveService\.syncRecord\(/,
    landing: [['product', 'sampleImageSynced'], ['accessory', 'sampleImageSynced']],
  },

  'ARRIVAL_FULL_API.accept': {
    fe: 'features/acceptance-detail/index.js', feKey: 'ARRIVAL_FULL_API.accept',
    // ⭐ 2026-10-16：注册处是**变量路径**（不是字面量 ✗）——
    //    `src/routes/workbench.js:252` 的 `router.post(arrivalTab.api.accept, …)`，
    //    而 `arrivalTab.api.accept` = `config/workbenchArrival.js` 的 '/purchase/arrivals/accept' ✓
    //    ⚠️ 这条是我 grep 了三轮才核到的（先以为是别的 router / catch-all ✗）⇒ 断言必须认"变量路径"这种形状 ✓
    route: 'src/routes/workbench/purchase.js', routeKey: /router\.post\(arrivalTab\.api\.accept/,
    config: 'src/config/workbenchArrival.js', configKey: /accept: '\/purchase\/arrivals\/accept'/,
    service: 'src/services/scanArrivalService.js', serviceKey: /const setScans/,
    landing: [
      ['purchaseOrderBatch', 'actualAmount'], ['purchaseOrderBatch', 'arrivalDate'],
      ['paymentTransaction', 'transactionDetailId'], ['paymentTransaction', 'batchNo'],
      ['liveInventory', 'stockKey'],
    ],
  },


  // ⭐ 2026-10-28（采购页进入生产）：采购页提交 = **多货品**那条既有链路。
  //    前端目标在 `config.endpoints.submit`（配置先行 ⇒ 源码里是变量路径，不是字面量）
  //    ④ 落点只读核过：`publishPurchaseRequest` 写「报货批次」(batchNo / 供应商 / 发生行为)
  //    ＋「采购明细」(数量 / 幂等键 / 采购明细ID) —— 列都在 schema 里真实存在。
  'config.endpoints.submit': {
    fe: 'features/procurement/api.js', feKey: 'api.post(config.endpoints.submit',
    route: 'src/routes/workbench/purchase.js', routeKey: /router\.post\(PROCUREMENT_PAGE\.endpoints\.submit/,
    service: 'src/services/procurementPageSubmitService.js', serviceKey: /engine\.submitDraft\(/,
    landing: [
      ['purchaseOrderBatch', 'batchNo'], ['purchaseOrderBatch', 'behavior'],
      ['purchaseRequest', 'quantity'], ['purchaseRequest', 'idempotencyKey'],
      ['purchaseRequest', 'detailId'], ['purchaseRequest', 'supplier'],
    ],
  },
  'config.endpoints.modify': {
    fe: 'features/procurement/api.js', feKey: 'api.post(config.endpoints.modify',
    route: 'src/routes/workbench/procurementModify.js', routeKey: /router\.post\(PROCUREMENT_PAGE\.endpoints\.modify/,
    service: 'src/services/procurementModifyService.js', serviceKey: /planModification\(/,
    landing: [
      ['purchaseRequest', 'quantity'], ['purchaseOrderBatch', 'quantity'],
      ['purchaseOrderBatch', 'document'],
    ],
  },
  "'/api/workbench/sales/delivery/deliveries'": {
    // 2026-12-09：交付/收款的网络编排搬到了 writes.js（模块 ≤200 行门禁）
    fe: 'features/sales-delivery/writes.js', feKey: "'/api/workbench/sales/delivery/deliveries'",
    route: 'src/routes/workbenchSalesDelivery.js', routeKey: /router\.post\('\/sales\/delivery\/deliveries'[\s\S]{0,600}?req\.body\?\.detailRecordIds/,
    service: 'src/services/salesDeliveryService.js', serviceKey: /deliver\(/,
    landing: [['salesDetail', 'fulfillmentStatus'], ['liveInventory', 'stockKey']],
  },
  "'/api/workbench/inventory/adjustments/pairs'": {
    fe: 'features/inventory/adjustment.js', feKey: '/api/workbench/inventory/adjustments/pairs',
    route: 'src/routes/workbenchInventoryAdjustment.js', routeKey: /pairs/,
    service: 'src/services/inventoryPairAdjustmentService.js', serviceKey: /adjustPairs/,
    landing: [['liveInventory', 'stockKey'], ['inventoryLedger', 'quantityChange']],
  },
  "'/api/workbench/inventory/adjustments/season-scan'": {
    fe: 'features/inventory/seasonAdjustment.js', feKey: '/api/workbench/inventory/adjustments/season-scan',
    route: 'src/routes/workbenchInventoryAdjustment.js', routeKey: /season-scan/,
    service: 'src/services/seasonAdjustmentService.js', serviceKey: /inventoryLedger/,
    landing: [['liveInventory', 'season'], ['inventoryLedger', 'quantityChange'], ['inventoryLedger', 'behavior'], ['inventoryLedger', 'operator']],
  },
  "'/api/workbench/sales/delivery/payments'": {
    fe: 'features/sales-delivery/writes.js', feKey: "'/api/workbench/sales/delivery/payments'",
    route: 'src/routes/workbenchSalesDelivery.js', routeKey: /router\.post\('\/sales\/delivery\/payments'[\s\S]{0,600}?req\.body\?\.payments/,
    service: 'src/services/salesDeliveryPaymentService.js', serviceKey: /const pay = async/,
    landing: [['paymentRecord', 'amount'], ['paymentRecord', 'status'], ['paymentRecord', 'method'], ['paymentRecord', 'receivedAt'], ['paymentRecord', 'tradeDirection']],
  },

  // ⭐ #1210：点「打印」只记**打印意图**（不写业务表）——
  //   落点是本地异步 job 文件：print_intent / print_job_id；真正的打印任务另由打印队列生成。
  'UI.api.item': {
    fe: 'features/returnWorkspace/index.js', feKey: 'api.post(UI.api.item',
    route: 'src/routes/workbenchReturnWorkspace.js', routeKey: /router\.post\('\/items'/,
    service: 'src/services/workbenchReturnWorkspaceService.js', serviceKey: /longDraftStore\.update/,
    externalLanding: [{ tableName: '本地长期退货草稿（data/return_drafts）', column: 'multi_items.return:pending' }],
  },
  'UI.api.clear': {
    fe: 'features/returnWorkspace/index.js', feKey: 'api.post(UI.api.clear',
    route: 'src/routes/workbenchReturnWorkspace.js', routeKey: /router\.post\('\/clear'/,
    service: 'src/services/workbenchReturnWorkspaceService.js', serviceKey: /const clear = async/,
    externalLanding: [{ tableName: '本地长期退货草稿（data/return_drafts）', column: 'multi_items.return:pending' }],
  },
  'UI.api.submit': {
    fe: 'features/returnWorkspace/index.js', feKey: 'api.post(UI.api.submit',
    route: 'src/routes/workbenchReturnWorkspace.js', routeKey: /router\.post\('\/submit'/,
    service: 'src/services/workbenchReturnWorkspaceService.js', serviceKey: /engineInstance\.submitDraft/,
    landing: [
      ['purchaseOrderBatch', 'batchNo'], ['purchaseOrderBatch', 'behavior'],
      ['purchaseOrderBatch', 'quantity'], ['purchaseOrderBatch', 'actualAmount'],
      ['purchaseOrderBatch', 'returnReason'], ['inventoryLedger', 'quantityChange'],
    ],
  },

  '`/api/workbench/inventory/adjustments/pairs/${encodeURIComponent(state.inventoryJobId)}/print-intent`': {
    fe: 'features/inventory/adjustment.js', feKey: '/print-intent',
    route: 'src/routes/workbenchInventoryAdjustment.js', routeKey: /router\.post\('\/pairs\/:jobId\/print-intent'/,
    service: 'src/services/inventoryPrintIntentService.js', serviceKey: /print_intent/,
    externalLanding: [{ tableName: '本地异步 job 文件（data/async_jobs）', column: 'print_intent / print_job_id' }],
  },

  // 2026-12-18：销售凭证打印（80mm 连续卷纸）→ 只入本地打印队列，不写业务表。
  "API + '/jobs'": {
    fe: 'features/sales-voucher/index.js', feKey: "api.post(API + '/jobs'",
    route: 'src/routes/salesVoucherPrint.js', routeKey: /router\.post\('\/jobs'/,
    service: 'src/services/labelPrintQueueService.js', serviceKey: /enqueueVoucher/,
    externalLanding: [{ tableName: '本地打印队列（server/data/label_print_jobs）', column: 'request (mode=voucher) / artifact.pdf' }],
  },
  // 2026-12-18：电子单据只是把凭证渲染成 PNG/PDF 交系统分享（企业微信），不写业务表。
  "API + '/electronic'": {
    fe: 'features/sales-voucher/index.js', feKey: "api.post(API + '/electronic'",
    route: 'src/routes/salesVoucherPrint.js', routeKey: /router\.post\('\/electronic'/,
    service: 'src/services/salesVoucherArtifactService.js', serviceKey: /renderSalesVoucherPdf/,
    externalLanding: [{ tableName: '电子单据（前端系统分享 → 企业微信）', column: '不写表；生成凭证 PNG / PDF' }],
  },
});

/**
 * ⚠️ **已登记、但本刀还没核到列**的提交 —— **如实登记**（≠"没问题" ✓）：
 * 要加新输入 ⇒ 必须先在这里登记**并**去核落点，否则 AC-LANDING-1 红 ✓
 */
const PENDING_LANDING = Object.freeze([
  'SCAN_PRINT_ENDPOINTS.report', 'SCAN_PRINT_ENDPOINTS.jobs',
  "'/api/workbench/label-print/jobs'",
]);

test('AC-LANDING-1 ⭐⭐ 每个提交键都得"说得出来落到哪张表哪一列"（新增输入 ⇒ 先登记 + 核落点 ⇒ 否则红 ✗）', () => {
  const unknown = submittedTargets().filter((t) => !(t in CHAINS) && !PENDING_LANDING.includes(t));
  assert.deepEqual(unknown, [],
    `⛔ 这些提交键**没有登记落点** ⇒ 加新输入前必须写清"落到哪张表哪一列" ✗：${unknown.join(' / ')}`);
});

test('AC-LANDING-2 ⭐ 已核的每条链四跳都在（前端 → 路由 → 服务 → **落点列存在**）—— 任一环断了就红 ✓', () => {
  for (const [target, chain] of Object.entries(CHAINS)) {
    const fe = read(`${FEATURE_DIR}/${chain.fe.replace(/^features\//, '')}`);
    assert.ok(fe.includes(chain.feKey), `① 前端没有发出 ${target} ✗`);
    assert.match(read(chain.route), chain.routeKey, `② 路由没读到 ${target} 的入参 ✗`);
    assert.match(read(chain.service), chain.serviceKey, `③ 服务没消费 ${target} ✗`);
    if (chain.config) assert.match(read(chain.config), chain.configKey, `②b 端点常量对不上 ${target} ✗`);
    for (const [table, column] of chain.landing || []) {
      const tableDef = V1_BITABLE_SCHEMA.tables[table];
      assert.ok(tableDef, `④ 落点表 ${table} 不存在 ✗`);
      assert.ok(tableDef.fields[column],
        `④ 落点列 \`${table}.${column}\` 不存在 ⇒ 这正是「到货说明」当时那种"写进不存在的东西" ✗（${target}）`);
    }
    for (const landing of chain.externalLanding || []) {
      assert.ok(landing.tableName && landing.column, `④ 外部落点未写清 ✗（${target}）`);
    }
  }
});

test('AC-LANDING-3 ⭐ 范例：把"到货说明"那种形状塞回来 ⇒ **红**（反向钉住 ✓）', () => {
  const batch = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;
  assert.equal(Object.prototype.hasOwnProperty.call(batch, 'acceptanceText'), false,
    '⭐「验收原话」那一列**确实**已不在 schema 里 ✓（她 2026-10-09 删的）⇒ 当时那个提交键在这里就会红 ✓');
  const missing = (table, column) => !V1_BITABLE_SCHEMA.tables[table]?.fields?.[column];
  assert.equal(missing('purchaseOrderBatch', 'acceptanceText'), true, '那条当时会红 ✓（这就是哨兵的意义）');
  assert.equal(missing('purchaseOrderBatch', 'actualAmount'), false, '而现在的落点（发生金额）是真列 ✓');
});

test('AC-LANDING-4 ⭐ 标签打印那一屏**只读**：没有任何输入控件、也没有 POST（防"参数被误存进表" ✗）', () => {
  const labels = read(`${FEATURE_DIR}/labels/index.js`);
  // 🔴 2026-11-09（业务负责人）：「选择编号打印」页也不要了 ⇒ 标签打印页只剩「扫码打印」聚焦屏，
  //   页面上**没有任何输入控件**（旧的筛选卡 / 编号输入 / 编号选择器全部物理删除）。
  assert.equal(/data-field="/.test(labels), false, '旧筛选/输入控件必须删干净（塞回任何一个都红）');
  assert.equal(/<input/.test(labels), false, '页面不许再有自己的输入框（编号从 URL / 扫码来）');
  assert.equal(/api\.post\(/.test(labels), false, '⛔ 标签打印那一屏**不许**有 POST');
});
