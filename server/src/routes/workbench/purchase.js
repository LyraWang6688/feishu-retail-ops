'use strict';

/**
 * 工作台「供应 / 采购」路由（从 routes/workbench.js 拆出，行为不变）。
 * 鉴权、no-store、ui-tap 仍由 workbench.js 的父 router 统一加。
 */
const express = require('express');
const { V1BitableGateway } = require('../../services/v1BitableGateway');
const { createPurchaseQueryRouter } = require('../purchaseQuery');
const { createPurchaseQueryService } = require('../../services/purchaseQueryService');
const { PurchaseWebhookService } = require('../../services/purchaseWebhookService');
const { PurchaseArrivalConversationService, parseActualAmount } = require('../../services/purchaseArrivalConversationService');
const { pageMessages } = require('../../config/purchaseArrivalTexts');
const { SCAN_WRITE } = require('../../config/scanWrite');
const arrivalTab = require('../../config/workbenchArrival');
// ⭐ 2026-11-09：到货状态值域的真源（未到货 / 已到货，可配）—— 验收页只收「未到货」。
const { PURCHASE_BEHAVIORS } = require('../../config/purchaseBehaviors');
const { createScanArrivalService } = require('../../services/scanArrivalService');
const { createPurchaseWriteBackgroundService } = require('../../services/purchaseWriteBackgroundService');
// #948：验收「后台那一跑」接**统一异步任务**（重试 / 最终失败发运营群）
const { createAsyncJobPurchaseRunner } = require('../../services/asyncJobPurchaseRunner');
const { getAsyncJobService } = require('../../services/asyncJobRuntime');
const { ASYNC_JOBS, ASYNC_JOB_TYPES } = require('../../config/asyncJobs');
const { logError, logWarn } = require('../../utils/logger');
const { readPageResult } = require('../../services/pageReadRoute');
const { createSupplyDocumentSyncService } = require('../../services/supplyDocumentSyncService');
const { createAcceptanceDocumentService } = require('../../services/acceptanceDocumentService');
const { createPurchaseTransactionService } = require('../../services/purchaseTransactionService');
// ⭐ 2026-10-28（采购页进入生产）：采购页的**只读读模型 + 提交**端点。
//   🔴 挂在本文件（= 既有 workbench 父 router 已挂载的子路由）⇒ **不改共享文件 `routes/workbench.js`**，
//     也自动带上父 router 的准入闸门 / no-store / ui-tap 结果事件（不新开鉴权）。
//   🔴 提交走既有 `multiItemOrderService` → `publishPurchaseRequest`（不新建写库路径）。
const { PROCUREMENT_PAGE } = require('../../config/procurementPage');
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { submitToastUrl } = require('../../utils/submitToast');
// ⭐ 2026-11-17：验收提交后的「是否打印」轻页 + 打印意图。
const { SOURCES } = require('../../config/labelPrintQueue');
const { getPrintPromptService } = require('../../services/printPromptRuntime');
const { printPromptUrlOf } = require('../../services/printPromptService');
const { getInventoryPrintIntentService } = require('../../services/inventoryPrintIntentRuntime');
const { createProcurementPageService } = require('../../services/procurementPageService');
const { createProcurementPageSubmitService } = require('../../services/procurementPageSubmitService');
const { createProcurementSubmittedService } = require('../../services/procurementSubmittedService');
const { createProcurementModifyService } = require('../../services/procurementModifyService');
const { createProcurementModifyDelivery } = require('../../services/procurementModifyDelivery');
const { registerProcurementModifyRoute } = require('./procurementModify');
// ⭐ 2026-12-03：已报货批次的整批删除（只删供应主表 + 采购明细）
const { registerProcurementDeleteRoute, createProcurementDeleteResolver } = require('./procurementDelete');
const { KeyedSerialQueue } = require('../../infrastructure/keyedSerialQueue');
const { registerProcurementSubmittedRoutes } = require('./procurementSubmitted');
const { createScanWriteService } = require('../../services/scanWriteService');
const { uploadAcceptanceDocument, safeFileName } = require('../../services/acceptanceDocumentUploadService');
const { registerAcceptanceChatImageRoutes } = require('./acceptanceChatImages');
const { parseExpressFee, createPurchaseExpressFeeService } = require('../../services/purchaseExpressFeeService');
const { createPurchaseAcceptanceSampleService } = require('../../services/purchaseAcceptanceSampleService');
const { SizeReferenceService } = require('../../services/sizeReferenceService');
const { createSupplierBalanceService } = require('../../services/supplierBalanceService');

const createWorkbenchPurchaseRoutes = ({ options = {}, ordersCache } = {}) => {
  const router = express.Router();
  // 同一批次的「修改 / 删除」共用一把串行队列键 ⇒ 改到一半不会被删掉（反之亦然）。
  const procurementBatchQueue = new KeyedSerialQueue();
  // 验收会话只给 /accept 用；历史 /confirm 入口已于 2026-12-05 删除。
  let purchaseArrivalConversation = options.purchaseArrivalConversation || null;
  // ⭐ 2026-11-17：验收单（对方单据）要在**主体写完之后**再写这一批的附件 —— 必须与验收链路
  //   共用同一个 `PurchaseWebhookService` 实例（同一个 store / gateway）。用例可注入 `options.webhooks`。
  //   🔴 事故修复：`runRest` 曾直接写 `webhooks.orderBatches...`，而 `webhooks` 只是
  //   `resolvePurchaseArrivalConversation()` 里的**局部变量** ⇒ 带验收单提交时后台抛 `webhooks is not defined`
  //   （库存/验收主体已写成功，附件永远没写、任务被标失败）。读实例一律走这个入口。
  let arrivalWebhooks = options.webhooks || null;
  const resolveArrivalWebhooks = (gateway) => {
    if (!arrivalWebhooks) {
      arrivalWebhooks = new PurchaseWebhookService({
        gateway: gateway || options.gateway || new V1BitableGateway(),
      });
    }
    return arrivalWebhooks;
  };
  const resolvePurchaseArrivalConversation = () => {
    if (!purchaseArrivalConversation) {
      const arrivalGateway = options.gateway || new V1BitableGateway();
      const webhooks = resolveArrivalWebhooks(arrivalGateway);
      const paymentTransactions = createPurchaseTransactionService({ gateway: arrivalGateway });
      purchaseArrivalConversation = new PurchaseArrivalConversationService({
        gateway: arrivalGateway,
        // ⚠️ 与采购链路**共用同一个任务存储**：`confirmArrival` 要读的草稿就在那里。
        store: webhooks.store,
        sizeReferences: webhooks.getSizeReferences,
        // 验收成功（库存 + 批次落表）后，再按供应商写 P交易明细；写失败让任务停在 posting，job 可重试。
        confirmArrival: async (taskId, task, operatorOpenId) => {
          const result = await webhooks.confirmArrival(taskId, task, operatorOpenId);
          const supplierRecordId = String(task?.supplier_record_id || '').trim();
          if (supplierRecordId) {
            await paymentTransactions.writeForSupplier({
              batchNo: task?.batch_no || '',
              batchRecordId: task?.batch_record_id || '',
              supplierRecordId,
              correlation: { task_id: taskId, batch_no: task?.batch_no || '' },
            });
          }
          return result;
        },
        // 入库之后把批次行的「到货状态」改成已到货 —— 仍是**既有** `PurchaseOrderBatchService`。
        markBatchArrived: async (batchNo, arriveOptions = {}) => {
          const behavior = await webhooks.references.resolveBehavior(PURCHASE_BEHAVIORS.inbound);
          return webhooks.orderBatches.markArrived(batchNo, {
            ...arriveOptions,
            behaviorRecordId: behavior?.recordId || '',
          });
        },
      });
    }
    return purchaseArrivalConversation;
  };
  /**
   * ⭐ 2026-11-12（业务负责人）：验收单上传 —— 手机拍照/选图；原始二进制 POST（不改全局 multipart），
   *   上传到本 Base 素材库拿 file_token，验收提交时一并写主表「对方单据」。
   */
  router.post('/purchase/arrivals/acceptance-doc', express.raw({ type: 'image/*', limit: '12mb' }), async (req, res) => {
    const buffer = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buffer || !buffer.length) {
      return res.status(400).json({ success: false, error: arrivalTab.texts.counterpartyDocInvalid });
    }
    let rawName = '';
    try { rawName = decodeURIComponent(String(req.get('x-file-name') || '')); } catch { rawName = ''; }
    try {
      const gateway = options.gateway || new V1BitableGateway();
      const fileToken = await uploadAcceptanceDocument({
        gateway,
        buffer,
        fileName: rawName,
        operation: arrivalTab.texts.acceptanceDocUploadOperation,
      });
      return res.json({ success: true, file: { file_token: fileToken, file_name: safeFileName(rawName) } });
    } catch (error) {
      logError('workbench.purchase.acceptance_doc.failed', {
        request_id: req.requestId, file_name: rawName, error: error.message,
      });
      return res.status(502).json({ success: false, error: arrivalTab.texts.counterpartyDocUploadFailed });
    }
  });

  registerAcceptanceChatImageRoutes(router, { options });
  /**
   * ⭐⭐ 2026-10-14 晚（业务负责人：「把老验收整块搬进工作台」✓ 真源 `docs/acceptance-into-workbench-full-2026-10-14.md`）
   *   · `GET /purchase/arrivals/detail`  —— **只读**该批采购明细（既有 `listPurchaseRequests` ✓ 不新造读取口 ✗）
   *   · `POST /purchase/arrivals/accept` —— 走**既有** `scanArrivalService`（start → addScan… → finish ✓
   *     幂等键 = 它自己的 `submitKeyOf(session)` ✓ 同键两跑只写一次 ✗）· 加库存仍走 `InventoryService.applyPurchase` ✓
   *     🔴 失败**如实**（人话 + 不当成功 ✗）
   *     ⭐⭐ **2026-10-16（task-56）起这一条是异步的**：start / addScan（= 校验那一半）仍**同步**，
   *       `finish`（= 写库那一半）丢给下面那件共用后台件 ⇒ 她**先拿到统一成功页** ✓（见下方注释）。
   */
  const purchaseQueryForArrival = () => {
    if (options.purchaseQuery) return options.purchaseQuery;
    // 🔴 2026-10-29 修（真机验证时抓到）：`createPurchaseQueryService(gateway, options)` 是**位置参数**
    //   （`services/purchaseQueryService.js:53`）——这里曾误传 `{ gateway }` **对象** ⇒ 真实环境里
    //   服务把那个对象当 gateway ⇒ `gateway.listAll is not a function` ⇒ `GET /purchase/arrivals/detail`
    //   **永远 400** ⇒ 验收页展开明细永远是"这一批的采购明细没读到" ✗（单测都注入替身，一直没抓住）。
    //   ⇒ 传 **gateway 本体**（与 `scanArrivalService.purchaseQueryOf` 同一个形状 ✓）。
    return createPurchaseQueryService(options.gateway || new V1BitableGateway());
  };
  // 验收详情 → 验收提交是两次 HTTP；同一批的采购明细和实时库存样品状态在 30 秒内复用，
  // 避免提交时再整表读一遍（详情页刚读过）。失败不缓存；验收成功后主动失效。
  const arrivalReadCache = new Map();
  const sampleStateCache = new Map();
  const readCacheTtlMs = Number(arrivalTab.readCacheTtlMs) || 30_000;
  const cacheGet = (map, key) => {
    const hit = map.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > readCacheTtlMs) {
      map.delete(key);
      return null;
    }
    return hit.value;
  };
  const cacheSet = (map, key, value) => {
    if (map.size > 100) {
      const oldest = [...map.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) map.delete(oldest[0]);
    }
    map.set(key, { at: Date.now(), value });
    return value;
  };
  const arrivalRowsOf = async (batchNo) => {
    const key = String(batchNo || '').trim();
    const cached = cacheGet(arrivalReadCache, key);
    if (cached) return cached;
    const query = purchaseQueryForArrival();
    const rows = (typeof query.listPurchaseRequestsForBatch === 'function'
      ? await query.listPurchaseRequestsForBatch({ batchNo: key })
      : await query.listPurchaseRequests({ batchNo: key, behaviorCode: PURCHASE_BEHAVIORS.order })) || [];
    return cacheSet(arrivalReadCache, key, rows);
  };
  let arrivalSampleStateService = null;
  const arrivalSampleStatesOf = async (productIds) => {
    const ids = [...new Set((productIds || []).map((id) => String(id || '').trim()).filter(Boolean))].sort();
    if (!ids.length) return new Map();
    const key = ids.join('|');
    const cached = cacheGet(sampleStateCache, key);
    if (cached) return cached;
    if (!arrivalSampleStateService) {
      arrivalSampleStateService = createPurchaseAcceptanceSampleService({
        gateway: options.gateway || new V1BitableGateway(),
      });
    }
    const states = await arrivalSampleStateService.stateOfProducts(ids);
    return cacheSet(sampleStateCache, key, states);
  };
  let acceptanceDocument = options.acceptanceDocument || null;
  const resolveAcceptanceDocument = () => acceptanceDocument || (acceptanceDocument = createAcceptanceDocumentService({
    purchaseWebhooks: resolveArrivalWebhooks(),
    supplyDocumentSync: resolveSupplyDocumentSync(),
  }));
  let supplyDocumentSync = options.supplyDocumentSync || null;
  const resolveSupplyDocumentSync = () => supplyDocumentSync || (supplyDocumentSync = createSupplyDocumentSyncService({
    gateway: options.gateway || new V1BitableGateway(),
  }));
  const arrivalCacheInvalidate = (batchNo) => {
    arrivalReadCache.delete(String(batchNo || '').trim());
    sampleStateCache.clear();
  };
  let arrivalSizeReferences = null;
  const validateArrivalSize = async (_productRecordId, size) => {
    if (!arrivalSizeReferences) {
      arrivalSizeReferences = new SizeReferenceService({ gateway: options.gateway || new V1BitableGateway() });
    }
    try {
      await arrivalSizeReferences.resolveByNumber(size);
      return true;
    } catch {
      return false;
    }
  };
  const arrivalService = options.arrival || createScanArrivalService({
    gateway: options.gateway || new V1BitableGateway(),
    validateSize: validateArrivalSize,
    config: (options.writeConfig || SCAN_WRITE).acceptance,
    store: options.arrivalStore,
    // 工作台 accept 直接用 `resolvePurchaseArrivalConversation()` 构造的会话（含 markBatchArrived）；
    // 扫码页那条旧链路不传（保持无这些写口）。
    arrivalConversation: () => resolvePurchaseArrivalConversation(),
    // ⭐ 2026-10-29（F1/F2）：两条新判据的人话真源在 `config/workbenchArrival.js`
    //   （服务自己的 `texts` 仍以 `SCAN_WRITE.texts` 为基底；这里只覆盖新增那两句 ✓）
    texts: {
      ...SCAN_WRITE.texts,
      acceptDuplicateLinesBody: arrivalTab.texts.duplicateLines,
    },
  });
  /**
   * ⭐⭐ 2026-10-16（task-56 · 业务负责人**弹窗选定 B**：「**工作台那半也接异步**」；她当天逐字
   *   「**补货、退货还有验收，它都是异步的**……都是一句『**已提交成功，数据会更新**』」）：
   *   工作台【确认到货】= **先回成功页（200 ＋ 统一那一句）⇒ 「后台那一跑」再写库** ✓
   *
   * 🔴 三条硬要求都落在这一处（判据见 `test/acceptAsyncWrite.test.js`）：
   *   ① **校验仍当场同步拦** ✗ —— 批次号缺失 / 明细读不到 / 空单 / 货号认不出 /
   *      尺码数量非法 / 不在本批 全部在**排后台之前**（拦住 ＋ 人话 ＋ **零业务写入** ＋ **一次后台都不排** ✓）。
   *   ② **绝不假装成功** ✗ —— 后台那一跑没成就记一条 warn ＋ 把原因落回会话 `last_error`
   *      （共用件 `services/purchaseWriteBackgroundService.js` 的 `markFailed` ✓）⇒ 可查、可重试 ✓。
   *   ③ **同一把 `submitKey` 原样透传** ✗ —— 键仍由既有 `arrivalService.submitKeyOf(session)` 算
   *      （**不取表单** ✗、不拼、不加后缀 ✓）；幂等三层（会话键 ｜ 批次任务闸门 ｜ 库存三元组）**一层都不拆** ✓。
   *
   * ⚠️ **复用既有共用件**（`createPurchaseWriteBackgroundService` ✓ #664）—— 不另造后台件 ✗；
   *    事件名 / 看门狗阈值都取既有配置（`SCAN_WRITE.events.purchaseBackground*` /
   *    `SCAN_WRITE.purchaseAsync` ⇒ `config/scanWrite.js` **一个字不动** ✓）。
   */
  // ⭐ 2026-11-09：统一异步任务服务**只取一次**（回执里要回 job_id；跑任务与算 id 用同一实例）。
  const asyncJobs = options.asyncJobs !== undefined ? options.asyncJobs : getAsyncJobService();
  const acceptBackground = options.acceptBackground || createPurchaseWriteBackgroundService({
    // #948：统一异步任务（重试 / 失败发运营群）；用例注入 `options.acceptBackground` 时不建
    jobRunner: options.purchaseJobRunner !== undefined
      ? options.purchaseJobRunner
      : createAsyncJobPurchaseRunner({ asyncJob: asyncJobs }),
    // 🔴 `runRest` = **既有写入口**（`scanArrivalService.finish` ✓ 不新开写库路径 ✗）——
    //    实参形状与改前那一次 `await arrivalService.finish(...)` **逐字同形**（键名一个不改 ✗）。
    runRest: async ({ requestId, submitKey, restInput = {} }) => {
      const result = await arrivalService.finish({
        openId: restInput.openId,
        actualAmount: restInput.actualAmount,
        submitKey,
        operatorOpenId: restInput.operatorOpenId,
        acceptedAt: restInput.acceptedAt || '',
        ...(restInput.sessionKey ? { sessionKey: restInput.sessionKey } : {}),
      });
      // ⭐ 2026-11-12：验收单（对方单据）随验收一起写；失败抛错 ⇒ 统一 job 重试。
      if (result?.ok === true && Array.isArray(restInput.counterpartyDocuments) && restInput.counterpartyDocuments.length) {
        // ⚠️ 必须走 `resolveArrivalWebhooks()`（不是函数外的局部变量——线上事故根因见上方注释）。
        await resolveArrivalWebhooks().orderBatches.writeCounterpartyDocument({
          batchNo: restInput.batchNo || '',
          documents: restInput.counterpartyDocuments,
          correlation: { batch_no: restInput.batchNo || '' },
        });
      }
      // ⭐ 验收单必须在本轮完成：先追加我方单据，再发原话题，最后同步云盘。
      //    旧链路没有 taskId 时保持既有同步行为；新链路由 service 内部保证顺序。
      if (result?.ok && result.taskId) {
        await resolveAcceptanceDocument().deliverForTask({
          requestId,
          batchNo: restInput.batchNo || '',
          batchRecordId: result.batch_record_id || '',
          taskId: result.taskId,
          operatorName: restInput.operatorName || '',
          correlation: { batch_no: restInput.batchNo || '', task_id: result.taskId },
        });
      } else if (result?.ok) {
        try {
          await resolveSupplyDocumentSync().syncBatch({
            batchNo: restInput.batchNo || '',
            batchRecordId: result.batch_record_id || '',
          });
        } catch (error) {
          logWarn('supply.document.sync.failed', {
            request_id: requestId, chain: 'accept', batch_no: restInput.batchNo || '',
            error: String(error?.message || error).slice(0, 200),
          });
        }
      }
      // 写完才作废订单列表缓存（她下一次读一定是新数据 ✓）——改前是"写成功后立刻作废"，语义不变 ✓
      if (result?.ok) ordersCache.invalidate();
      if (result?.ok && restInput.expressFee > 0) await createPurchaseExpressFeeService({ gateway: options.gateway || new V1BitableGateway() }).recordForPurchase({ batchRecordId: result.batch_record_id || '', amount: restInput.expressFee, operatorOpenId: restInput.operatorOpenId });
      return result;
    },
    // 🔴 失败如实：共用件已经记了 warn；这里把**原因**落回会话（可查、可重试 ✓ 绝不吞成成功 ✗）。
    markFailed: async ({ requestId, context = {}, result, error }) => {
      const message = String(result?.message || error?.message || '').trim();
      if (!message) return;
      try {
        const session = await arrivalService.get(String(context.openId || ''), String(context.sessionKey || ''));
        if (session?.session_id) {
          await arrivalService.store.update(session.session_id, { last_error: message });
        }
      } catch (markError) {
        logWarn(SCAN_WRITE.events.purchaseBackgroundMarkFailed, {
          request_id: requestId, chain: 'accept',
          error: String(markError?.message || markError).slice(0, 200),
        });
      }
    },
    purchaseAsync: (options.writeConfig && options.writeConfig.purchaseAsync) || SCAN_WRITE.purchaseAsync || {},
    config: {
      events: {
        restTiming: SCAN_WRITE.events.purchaseBackgroundTiming,
        restFailed: SCAN_WRITE.events.purchaseBackgroundFailed,
        markFailedError: SCAN_WRITE.events.purchaseBackgroundMarkFailed,
      },
      // 失败日志里的提示语也走注入（后台件不写中文 ✗）
      texts: { backgroundFailedNotified: ASYNC_JOBS.texts.hints.backgroundFailedNotified },
    },
  });
  router.get(arrivalTab.api.detail, async (req, res) => {
    const batchNo = String(req.query?.[arrivalTab.fields.batchNo] || '').trim();
    // ⭐ 2026-11-10：按供应商拆卡后，明细只回**这个供应商**的那部分（缺省 = 整批，兼容旧页面）。
    const supplierRecordId = String(req.query?.[arrivalTab.fields.supplierRecordId] || '').trim();
    if (!batchNo) return res.status(400).json({ success: false, error: arrivalTab.texts.batchMissing });
    try {
      let rows = await arrivalRowsOf(batchNo);
      if (supplierRecordId) {
        rows = rows.filter((row) => String(row.supplier_record_id || '').trim() === supplierRecordId);
      }
      if (!rows.length) return res.json({ success: true, rows: [], notice: arrivalTab.texts.emptyDetail });
      // 2026-11-18：只读判断每个编号要不要她选样品尺码；短 TTL 缓存供提交复用。
      const sampleStates = await arrivalSampleStatesOf(rows.map((row) => row.product_record_id));
      // ⭐ **只读**：只回 货号 / 尺码 / 数量（前端渲染成不可输入的清单 ✓）
      return res.json({
        success: true,
        rows: rows.map((row) => {
          const mapped = {
            // ⭐ 2026-11-09（业务负责人：验收明细在**同一批次号内按编号分组**）：
            //   采购页卡片标题是「货号 · 颜色」⇒ 明细也用同一口径分组显示：
            //   `item_no` 优先取货号（`product_item_no`），`color` 取颜色，另回 `编号`（复合值）兜底。
            item_no: row.product_item_no || row.item_no || '',
            color: row.product_color || row.color || '',
            number: row.product_number || '',
            size: row.size ?? '',
            quantity: row.quantity ?? 0,
            ...(Number(row.product_cost) > 0 ? { cost: Number(row.product_cost) } : {}),
            product_record_id: row.product_record_id || '',
            ...(row.product_delisted === true ? { delisted: true, delisted_label: row.product_delisted_label || '' } : {}),
          };
          // 2026-11-18：没有样品（含无库存）⇒ 前端必须让她选一个本次入库尺码做样品。
          const sampleState = sampleStates.get(String(row.product_record_id || '').trim());
          if (sampleState && !sampleState.unavailable) {
            mapped.needs_sample_choice = sampleState.needsSampleChoice === true;
            mapped.has_stock = sampleState.hasStock === true;
            mapped.has_sample = sampleState.hasSample === true;
          }
          // 只有按供应商拆卡的请求（带 supplierRecordId）才回供应商列 —— 旧页面响应形状保持不变。
          if (supplierRecordId) mapped.supplier_record_id = row.supplier_record_id || '';
          return mapped;
        }),
      });
    } catch (error) {
      logError('workbench.purchase.arrival_detail.failed', { request_id: req.requestId, batch_no: batchNo, error: error.message });
      return res.status(400).json({ success: false, error: arrivalTab.texts.detailFailed });
    }
  });
  router.post(arrivalTab.api.accept, async (req, res) => {
    const acceptedAt = new Date().toISOString();
    const openId = req.workbenchUser?.open_id;
    const batchNo = String(req.body?.[arrivalTab.fields.batchNo] || '').trim();
    // ⭐ 2026-11-10（业务负责人：验收按采购明细的供应商拆卡）：本次验收哪一家供应商。
    //   缺省 = 旧页面整批验收（兼容）；新页面必传。
    const supplierRecordId = String(req.body?.[arrivalTab.fields.supplierRecordId] || '').trim();
    const lines = Array.isArray(req.body?.[arrivalTab.fields.lines]) ? req.body[arrivalTab.fields.lines] : [];
    const rawDocs = Array.isArray(req.body?.[arrivalTab.fields.counterpartyDocuments])
      ? req.body[arrivalTab.fields.counterpartyDocuments] : [];
    if (rawDocs.length > 5) {
      return res.status(400).json({ success: false, error: arrivalTab.texts.counterpartyDocTooMany });
    }
    const counterpartyDocuments = [];
    for (const doc of rawDocs) {
      const fileToken = String(doc?.fileToken || doc?.file_token || '').trim();
      const fileName = String(doc?.fileName || doc?.file_name || '').trim();
      if (!fileToken || fileToken.length > 512 || fileName.length > 200) {
        return res.status(400).json({ success: false, error: arrivalTab.texts.counterpartyDocInvalid });
      }
      counterpartyDocuments.push({ fileToken, fileName });
    }
    if (!batchNo) return res.status(400).json({ success: false, error: arrivalTab.texts.batchMissing });
    try {
      // ⭐⭐ 2026-10-17（业务负责人逐字）：「验收就是我报货、然后货到了，我需要验收；
      //   退货是发给别人的，也就不用验收」⇒ **硬闸门**：只有「发生行为 = 报货」的批次能验收；
      //   退货批次 ⇒ 400 ＋ 人话 ＋ **零写入**（`scanArrivalService` 自己不判行为，必须在这里挡）。
      const batchRows = await arrivalRowsOf(batchNo);
      if (batchRows.some((row) => String(row.behavior_code || '').trim() === PURCHASE_BEHAVIORS.return)) {
        return res.status(400).json({ success: false, error: arrivalTab.texts.notRequestBatch });
      }
      // ⭐⭐ 2026-11-09（业务负责人真机：「只展示未到货，不需要显示已到货」）：
      //   已到货批次**不许再验收** —— 前端不再渲染它，但后端也挡一道（防旧页面/双击/手工请求）：
      //   400 + 人话 + **零写入 + 一次后台都不排**。
      if (batchRows.some((row) => String(row.behavior_code || '').trim() === PURCHASE_BEHAVIORS.inbound)) {
        return res.status(400).json({ success: false, error: arrivalTab.texts.alreadyAccepted });
      }
      // ⭐ 2026-11-10：传了供应商 ⇒ 必须在这一批的采购明细里真的有它（防旧页面/手工请求）。
      if (supplierRecordId && !batchRows.some((row) => String(row.supplier_record_id || '').trim() === supplierRecordId)) {
        return res.status(400).json({ success: false, error: arrivalTab.texts.supplierNotInBatch });
      }
      // ⭐ 2026-11-10（业务负责人：会话按「用户 + 批次 + 供应商」隔离）：
      //   工作台验收每张卡各一份会话；连验不同批次/供应商时不会互相覆盖。
      // 没有供应商的旧请求（旧页面/测试）仍走原来的「一人一份」会话，保持兼容。
      const sessionKey = supplierRecordId ? `${batchNo}::${supplierRecordId}` : '';
      // ① 开会话（既有 `start` 读该批采购明细 ✓ 读不到 ⇒ 它自己的人话 `no_request_rows` ✓ 如实回 400 ✗）
      const started = await arrivalService.start({
        openId, batchNo, supplierRecordId, operatorOpenId: openId,
        ...(sessionKey ? { sessionKey } : {}),
      });
      if (!started?.ok) {
        const status = started?.reason === 'not_wired' ? 503 : 400;
        return res.status(status).json({ success: false, error: started?.message || arrivalTab.texts.detailFailed });
      }
      // ② ⭐⭐ 2026-10-29（F1/F2 · Lead 批）：**整单替换**会话清单（不再是逐行 `addScan`）。
      //    为什么（main 上的真 bug）：
      //      · 逐行 `addScan` 只认"本批申请行里已有的 (款,尺码)"；
      //      · `addScan` 对"已经记过的行"返回 duplicate（数字不变）⇒ 她**改数量不生效 / 改 0 删不掉** ✗。
      //    ⇒ 页面提交的是**整张清单**，就用 `setScans` 把它整张落进去 ✓（校验不通过 ⇒ 400 + 会话一个字不动）。
      const submittedLines = [];
      for (const line of lines) {
        const productRecordId = String(line?.[arrivalTab.fields.productRecordId] || '').trim();
        const size = Number(line?.[arrivalTab.fields.size]);
        // ⭐ 数量**允许 0**（= 这一行没到）——「整单替换」语义下 0 与"从清单里删掉"同义；
        //   负数 / 小数 / 非数字才是非法（照旧 400）。
        const quantity = Number(line?.[arrivalTab.fields.quantity]);
        if (!productRecordId) {
          // 提交行没有货品 record_id：如实说（不许静默丢 ✗）
          return res.status(400).json({ success: false, error: arrivalTab.texts.itemNoUnresolved });
        }
        if (!Number.isSafeInteger(size) || !Number.isSafeInteger(quantity) || size <= 0 || quantity < 0) {
          return res.status(400).json({ success: false, error: arrivalTab.texts.sizeInvalid });
        }
        submittedLines.push({ product_record_id: productRecordId, size, quantity });
      }
      // 2026-12-03：选样品改为**可选** —— 可以只选一部分，也可以一个都不选；
      //   没选的货品本次到货全部按门盒入库。前端弹窗只负责交互；这里仍按**本次提交的入库尺码**
      //   做一次“提供了但不在本次入库尺码”的防错（防旧页面/手工请求/选择过期）。
      const rawSampleChoices = req.body?.[arrivalTab.fields.sampleChoices];
      const requestedSampleChoices = {};
      if (rawSampleChoices && typeof rawSampleChoices === 'object' && !Array.isArray(rawSampleChoices)) {
        for (const [productId, size] of Object.entries(rawSampleChoices)) {
          const product = String(productId || '').trim();
          const wanted = Number(size);
          if (product && Number.isSafeInteger(wanted) && wanted > 0) requestedSampleChoices[product] = wanted;
        }
      }
      const sizesByProduct = new Map();
      for (const line of submittedLines) {
        const product = String(line.product_record_id || '').trim();
        if (!sizesByProduct.has(product)) sizesByProduct.set(product, new Set());
        sizesByProduct.get(product).add(Number(line.size));
      }
      // 只校验**提供了**的尺码：对本次提交的货品，选了但不在本次入库尺码 ⇒ 400；
      //   没选 = 允许（该货品本次全门盒）。不读实时库存 ⇒ 选样品不依赖“当前有没有样品”。
      for (const [product, chosen] of Object.entries(requestedSampleChoices)) {
        if (!sizesByProduct.has(product)) continue;
        if (!sizesByProduct.get(product).has(chosen)) {
          return res.status(400).json({ success: false, error: arrivalTab.texts.sampleChoiceInvalid });
        }
      }
      const sampleChoices = {};
      for (const [product, chosen] of Object.entries(requestedSampleChoices)) {
        if (sizesByProduct.has(product)) sampleChoices[product] = chosen;
      }
      // ⭐ 2026-11-17：验收提交成功后「是否打印」页的候选货品（只列本次实际到货 >0 的款）。
      const infoByProduct = new Map();
      for (const row of Array.isArray(batchRows) ? batchRows : []) {
        const id = String(row?.product_record_id || '').trim();
        if (!id || infoByProduct.has(id)) continue;
        infoByProduct.set(id, {
          recordId: id,
          itemNo: String(row.product_item_no || row.item_no || '').trim(),
          color: String(row.product_color || row.color || '').trim(),
          number: String(row.product_number || row.number || '').trim(),
        });
      }
      const printProducts = [];
      const seenPrintProducts = new Set();
      for (const line of submittedLines) {
        const id = String(line.product_record_id || '').trim();
        if (!id || Number(line.quantity) <= 0 || seenPrintProducts.has(id)) continue;
        seenPrintProducts.add(id);
        printProducts.push(infoByProduct.get(id) || { recordId: id, itemNo: '', color: '', number: '' });
      }
      const replaced = await arrivalService.setScans({
        openId, lines: submittedLines,
        ...(Object.keys(sampleChoices).length ? { sampleChoices } : {}),
        ...(sessionKey ? { sessionKey } : {}),
      });
      if (!replaced?.ok) {
        return res.status(400).json({ success: false, error: replaced?.message || arrivalTab.texts.acceptFailed });
      }
      // ③ 同步闸门（🔴 **校验必须留在同步路径** ✗ —— 不许顺手挪进后台）：
      //    · `no_session` / `no_scan_lines`（空单）＝ **写层自己的判据与文案**（`scanArrivalService.finish`
      //      用的就是这两条 ✓ 本文件照它那两句回，不新写中文 ✗）；
      //    · 金额 = `PurchaseArrivalConversationService` 里**唯一那一份** `parseActualAmount`
      //      ＋ `config/purchaseArrivalTexts` 的 `pageMessages.m2/m3` ✓（不抄第二份规则 ✗）。
      //    ⚠️ 顺序与**改前那一版同步路径**逐字一致（会话 ⇒ 空单 ⇒ 金额）——两个都错时提示不换 ✗。
      //    命中 ⇒ **400 ＋ 人话 ＋ 零业务写入 ＋ 一次后台都不排** ✓。
      const session = await arrivalService.get(openId, sessionKey);
      if (!session) {
        return res.status(400).json({ success: false, error: SCAN_WRITE.texts.acceptNoSessionBody });
      }
      if (!(session.scans || []).length) {
        return res.status(400).json({ success: false, error: SCAN_WRITE.texts.acceptNoScansBody });
      }
      const amount = parseActualAmount(req.body?.[arrivalTab.fields.actualAmount]);
      if (!amount.ok) {
        return res.status(400).json({
          success: false,
          error: amount.reason === 'amount_missing' ? pageMessages.m2 : pageMessages.m3,
        });
      }
      const expressFee = parseExpressFee(req.body?.[arrivalTab.fields.expressFee]); if (!expressFee.ok) return res.status(400).json({ success: false, error: arrivalTab.texts.expressFeeInvalid });
      // 2026-12-03：金额通过后不再校验“必须选样品尺码”——没选 = 允许（该货品本次全门盒）。
      // ④ 幂等键：**服务端算**（既有 `submitKeyOf(session)` ✓ 不取表单里的键 ✗）——
      //    ⚠️ 它**只在这里算一次**，原样交给后台那一跑（同一把键 ⇒ 幂等第一层仍在 ✓）。
      const submitKey = arrivalService.submitKeyOf(session);
      // ⭐ 2026-11-09：统一 job_id（与 jobRunner 入队用的是同一个 `jobIdFor(type, submitKey)`）
      const jobId = asyncJobs && typeof asyncJobs.jobIdFor === 'function'
        ? asyncJobs.jobIdFor(ASYNC_JOB_TYPES.PURCHASE_ACCEPTANCE, submitKey) : '';
      // ⑤ 排「后台那一跑」（🔴 **不 await** ⇒ 她**先拿到成功页** ✓；写库仍在既有 `finish` 里 ✗ 不新开路径）。
      //    ⚠️ 位置**必须在上面那几道校验之后**：先排后台再校验 = 把"她填错了"变成"看起来成功" ✗。
      const acceptanceBackground = acceptBackground.schedulePurchaseRest({
        chain: 'accept',
        requestId: req.requestId,
        submitKey,
        context: { openId, requestId: req.requestId, batchNo, sessionKey },
        // #948：统一任务记录 / 失败群通知要用的元数据（**不进**写库入参）
        jobMeta: {
          ownerOpenId: openId,
          operatorName: req.workbenchUser?.name || '',
          batchNo,
          step: ASYNC_JOBS.texts.stepLabels.purchaseAcceptance,
        },
        restInput: {
          openId,
          batchNo,
          // ⚠️ 金额**原样**透传（不改成 `amount.value`）—— 形状与改前那一次 `finish(...)` 逐字同形 ✓；
          //    金额规则在写层还会再走一遍同一份解析（幂等、无副作用 ✓）。
          actualAmount: req.body?.[arrivalTab.fields.actualAmount],
          expressFee: expressFee.value,
          acceptedAt,
          operatorOpenId: openId,
          operatorName: req.workbenchUser?.name || '',
          // ⭐ 会话隔离：后台 finish 必须读同一张卡的那份会话（不拿"当前最新"覆盖）
          ...(sessionKey ? { sessionKey } : {}),
          // ⭐ 验收单（对方单据）—— finish 成功后追加附件；失败由 job 重试
          ...(counterpartyDocuments.length ? { counterpartyDocuments } : {}),
        },
      });
      // ⭐ 2026-11-17：验收提交后先回「是否打印」轻页；她勾选后记打印意图，
      //   等这条库存 job 成功再建打印任务（与库存调整同一套意图）。
      let printPromptUrl = '';
      if (options.printPrompt !== false && jobId && printProducts.length) {
        const prompt = getPrintPromptService().create({
          kind: 'acceptance',
          source: SOURCES.acceptance,
          operationId: jobId,
          ownerOpenId: openId,
          products: printProducts,
          returnUrl: submitToastUrl({}),
        });
        if (prompt) printPromptUrl = printPromptUrlOf(prompt.token);
      }
      if (printPromptUrl) {
        void Promise.resolve(acceptanceBackground)
          .then((result) => (result?.ok === false ? null : getInventoryPrintIntentService().flush(jobId)))
          .catch((error) => logWarn('workbench.purchase.arrival_accept.print_intent_flush_failed', {
            request_id: req.requestId, job_id: jobId, error: error.message,
          }));
      }
      // ⑥ 成功页 = **统一那一句**（「已提交成功，数据会更新」· 真源在 `config/scanPage.js` 的
      //    `SCAN_PAGE.saleSuccess` ✓ 本文件不新造字面量 ✗）。
      //    ⚠️ **不许**回 "已确认到货"：这一刻后台还没写 ⇒ 那是假成功 ✗（真失败另有出口：
      //       后台件的 warn ＋ 会话 `last_error` ⇒ 可查、可重试 ✓）。
      arrivalCacheInvalidate(batchNo);
      return res.json({
        success: true,
        accepted: true,
        batchNo,
        message: arrivalTab.texts.submitted,
        // ⭐ 2026-11-09（业务负责人）：回执带上统一 job_id，页面/日志可查 `/api/workbench/async-jobs/:jobId`
        job_id: jobId,
        // ⭐ 2026-11-09（业务负责人：回执统一成 toast）：地址由共享的 `submitToastUrl()` 构造
        //   （文案 / 落点 / 参数名全在 `config/submitToast.js`；前端只负责 assign ✓）。
        // ⭐ 2026-11-17：有候选货品时先回「是否打印」轻页；点完再回工作台 toast。
        redirect_url: printPromptUrl || submitToastUrl({}),
        ...(printPromptUrl ? { print_prompt_url: printPromptUrl } : {}),
      });
    } catch (error) {
      logError('workbench.purchase.arrival_accept.failed', { request_id: req.requestId, batch_no: batchNo, error: error.message });
      const status = error?.statusCode === 400 ? 400 : error?.statusCode === 503 ? 503 : 502;
      return res.status(status).json({ success: false, error: error.message });
    }
  });
  // 采购页数据 / 提交 / 今日已提交修改。依赖延迟构建，便于测试注入。
  let procurementPage = options.procurementPage || null;
  const resolveProcurementPage = () => {
    if (!procurementPage) {
      procurementPage = createProcurementPageService({
        gateway: options.gateway || new V1BitableGateway(),
        config: PROCUREMENT_PAGE,
      });
    }
    return procurementPage;
  };
  let procurementSubmit = options.procurementSubmit || null;
  const resolveProcurementSubmit = () => {
    if (!procurementSubmit) {
      const procurementGateway = options.gateway || new V1BitableGateway();
      procurementSubmit = createProcurementPageSubmitService({
        gateway: procurementGateway,
        config: PROCUREMENT_PAGE,
        writeService: options.scanWrite || createScanWriteService({
          gateway: procurementGateway, config: SCAN_WRITE,
        }),
      });
    }
    return procurementSubmit;
  };
  const procurementTexts = PROCUREMENT_PAGE.texts;
  let procurementSubmitted = options.procurementSubmitted || null;
  const resolveProcurementSubmitted = () => {
    if (!procurementSubmitted) {
      const gateway = options.gateway || new V1BitableGateway();
      procurementSubmitted = createProcurementSubmittedService({
        gateway,
        purchaseQuery: options.purchaseQuery || createPurchaseQueryService(gateway),
      });
    }
    return procurementSubmitted;
  };
  let procurementModify = options.procurementModify || null;
  const resolveProcurementModify = () => {
    if (!procurementModify) {
      const gateway = options.gateway || new V1BitableGateway();
      const webhooks = options.webhooks || new PurchaseWebhookService({ gateway });
      const delivery = createProcurementModifyDelivery({
        gateway,
        schema: options.schema || V1_BITABLE_SCHEMA,
        config: PROCUREMENT_PAGE,
        purchaseWebhooks: webhooks,
        orderBatches: webhooks.orderBatches,
      });
      procurementModify = createProcurementModifyService({
        gateway,
        schema: options.schema || V1_BITABLE_SCHEMA,
        config: PROCUREMENT_PAGE,
        purchaseQuery: options.purchaseQuery || createPurchaseQueryService(gateway),
        orderBatches: webhooks.orderBatches,
        sizeReferences: new SizeReferenceService({ gateway }),
        deliverRevision: delivery.deliver,
        // 与删除共用同一把队列 ⇒ 同一批次的改/删串行（2026-12-03）
        queue: procurementBatchQueue,
      });
    }
    return procurementModify;
  };
  // ⭐ 2026-12-03：整批删除（同步；只删供应主表 + 采购明细）；装配在 ./procurementDelete 里。
  registerProcurementDeleteRoute({
    router,
    resolveDelete: createProcurementDeleteResolver({
      options, queue: procurementBatchQueue, webhooksOf: resolveArrivalWebhooks,
    }),
    logError,
  });
  registerProcurementSubmittedRoutes({
    router, endpoints: PROCUREMENT_PAGE.endpoints,
    resolveSubmitted: resolveProcurementSubmitted, texts: procurementTexts, logError,
  });
  registerProcurementModifyRoute({
    router, options, asyncJobs, resolveModify: resolveProcurementModify,
    texts: procurementTexts, logError,
  });
  router.get(PROCUREMENT_PAGE.endpoints.replenish, async (req, res) => {
    try {
      const result = await readPageResult('procurement_replenish',
        () => resolveProcurementPage().loadReplenish({ requestId: req.requestId }));
      return res.json({ success: true, ...result });
    } catch (error) {
      logError('workbench.procurement.replenish.failed', { request_id: req.requestId, error: error.message });
      return res.status(502).json({ success: false, error: procurementTexts.loadFailed });
    }
  });
  router.get(PROCUREMENT_PAGE.endpoints.newProducts, async (req, res) => {
    try {
      const result = await readPageResult('procurement_new_products',
        () => resolveProcurementPage().loadNewProducts({ requestId: req.requestId }));
      return res.json({ success: true, ...result });
    } catch (error) {
      logError('workbench.procurement.new_products.failed', { request_id: req.requestId, error: error.message });
      return res.status(502).json({ success: false, error: procurementTexts.loadFailed });
    }
  });
  // 扫码报货：货品不在当前补货/上新列表时，按 recordId 取一张手动卡（只读一个货品）。
  router.get(PROCUREMENT_PAGE.endpoints.manualProduct, async (req, res) => {
    const productRecordId = String(req.query?.productRecordId || req.query?.product_record_id || '').trim();
    try {
      const result = await resolveProcurementPage().loadManualProduct({
        productRecordId, requestId: req.requestId,
      });
      return res.json({ success: true, ...result });
    } catch (error) {
      logError('workbench.procurement.manual_product.failed', {
        request_id: req.requestId, product_record_id: productRecordId, error: error.message,
      });
      const status = error?.statusCode === 400 ? 400 : 502;
      return res.status(status).json({
        success: false,
        error: status === 400 ? error.message : procurementTexts.loadFailed,
      });
    }
  });
  router.post(PROCUREMENT_PAGE.endpoints.submit, async (req, res) => {
    try {
      // 🔴 同步校验全在 `procurementPageSubmitService.submit` 里（校验不通过 ⇒ 人话 + **零写入**）；
      //    通过之后才排「后台那一跑」，HTTP 先回统一那一句（「已提交成功，数据会更新」）。
      const result = await resolveProcurementSubmit().submit({
        openId: req.workbenchUser?.open_id,
        submitKey: req.body?.submitKey,
        items: req.body?.items,
        requestId: req.requestId,
      });
      if (!result.ok) {
        const status = result.code === 'behavior_missing' ? 502 : 400;
        return res.status(status).json({ success: false, code: result.code, error: result.message });
      }
      // ⭐ 2026-11-08（A 方案）：成功回执统一成「回工作台 + shared/toast.js」——
      //   地址由共享的 `submitToastUrl()` 构造（文案同 `config/submitToast.js` 唯一真源）；
      //   前端清完草稿后 `location.assign(redirect_url)`，工作台顶部弹统一 toast。
      return res.json({
        success: true,
        accepted: true,
        reused: result.reused === true,
        message: result.message,
        redirect_url: submitToastUrl({}),
      });
    } catch (error) {
      logError('workbench.procurement.submit.failed', { request_id: req.requestId, error: error.message });
      return res.status(502).json({ success: false, error: procurementTexts.submitFailed });
    }
  });
  // 「供应 → 供应分析」只读：供应商最新余额 + 最近 30 天 P 交易明细。
  let supplierBalance = options.supplierBalance || null;
  const resolveSupplierBalance = () => {
    if (!supplierBalance) {
      supplierBalance = createSupplierBalanceService({ gateway: options.gateway || new V1BitableGateway() });
    }
    return supplierBalance;
  };
  router.get('/purchase/supplier-balances', async (req, res) => {
    try {
      const result = await readPageResult('supplier_balances', () => resolveSupplierBalance().list());
      return res.json({ success: true, ...result });
    } catch (error) {
      logError('workbench.purchase.supplier_balances.failed', { request_id: req.requestId, error: error.message });
      return res.status(502).json({ success: false, error: 'supplier_balances_failed' });
    }
  });
  router.use('/purchase', createPurchaseQueryRouter({ gateway: options.gateway || new V1BitableGateway() }));
  return router;
};
module.exports = { createWorkbenchPurchaseRoutes };
