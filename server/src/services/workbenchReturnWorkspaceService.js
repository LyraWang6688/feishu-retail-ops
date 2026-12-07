'use strict';

/**
 * 退货工作台（仿当季调整）的服务层。
 *
 * 页面只做三件事：读长期草稿 / 把当前货品写回长期草稿 / 调这里提交。
 * 提交仍走既有 `multiItemOrderService` + `purchaseReturnService`，不新造写库链路。
 */
const { V1BitableGateway } = require('./v1BitableGateway');
const { createReturnLongDraftStore } = require('./returnLongDraftStore');
const { groupItemsBySupplier } = require('./supplierSubmissionSplit');
const { createMultiItemOrderService } = require('./multiItemOrderService');
const { createScanPageService } = require('./scanPageService');
const { createScanWriteService } = require('./scanWriteService');
const { resolveMultiItemOrderConfig } = require('../config/multiItemOrder');
const { SCAN_PAGE } = require('../config/scanPage');
const { SCAN_WRITE } = require('../config/scanWrite');
const { RETURN_WORKSPACE } = require('../config/returnWorkspace');
// ⭐ 2026-12-07：「卖完下架」判据与销售/扫码退货**共用同一份**（不另写）。
const { soldOutCandidates } = require('./stockDelistCandidates');
const { logWarn } = require('../utils/logger');
// ⭐ 2026-12-07（业务负责人）：「退货是异步，要有统一 toast + 自动回工作台」——
//   复用采购共用的「后台那一跑」登记簿（`scheduleCustomRest`），页面立刻回执、后台接着写。
const { DELIST_TEXTS, createDelistAfterSubmit, createReturnBackgroundScheduler } = require('./returnWorkspaceSupport');
const { resolvePurchaseReturnImageOptions } = require('./purchaseReturnImageWiring');
const { purchaseEntryViolation } = require('../config/returnEntryRules');

const pendingKey = 'return:pending';
const positiveInt = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const engineItemOf = (item) => ({
  product_record_id: String(item.productRecordId || ''),
  number: String(item.number || ''),
  item_no: String(item.itemNo || ''),
  color: String(item.color || ''),
  supplier_record_id: String(item.supplierRecordId || ''),
  stock_total: item.stockTotal,
  entries: (Array.isArray(item.entries) ? item.entries : []).map((entry) => ({ size: entry.size, quantity: entry.quantity })),
  amount_cents: item.amountCents,
  amount_source: item.amountSource,
  return_reason: item.returnReason,
});
const publicItem = (item) => ({
  productRecordId: String(item?.product_record_id || item?.productRecordId || ''),
  number: String(item?.number || ''),
  itemNo: String(item?.item_no || item?.itemNo || ''),
  color: String(item?.color || ''),
  supplierRecordId: String(item?.supplier_record_id || item?.supplierRecordId || ''),
  supplierName: String(item?.supplier_name || item?.supplierName || ''),
  stockTotal: Number.isFinite(Number(item?.stock_total)) ? Number(item.stock_total) : null,
  entries: (Array.isArray(item?.entries) ? item.entries : []).map((entry) => ({
    size: String(entry?.size ?? '').trim(), quantity: Number(entry?.quantity),
  })),
  amountCents: Number.isInteger(item?.amount_cents) ? item.amount_cents : null,
  amountSource: item?.amount_source === 'auto' ? 'auto' : 'manual',
  returnReason: String(item?.return_reason || ''),
});
const normalizeItem = (input = {}) => {
  const productRecordId = String(input.productRecordId || input.product_record_id || '').trim();
  if (!productRecordId) throw Object.assign(new Error(RETURN_WORKSPACE.texts.itemMissing), { statusCode: 400 });
  const entries = (Array.isArray(input.entries) ? input.entries : []).map((entry) => ({
    size: String(entry?.size ?? '').trim(), quantity: positiveInt(entry?.quantity),
  }));
  if (!entries.length || entries.some((entry) => !entry.quantity)) {
    throw Object.assign(new Error(RETURN_WORKSPACE.texts.itemInvalid), { statusCode: 400 });
  }
  const amountCents = input.amountCents === null || input.amountCents === undefined
    ? null : Number(input.amountCents);
  if (amountCents !== null && (!Number.isInteger(amountCents) || amountCents < 0)) {
    throw Object.assign(new Error(RETURN_WORKSPACE.texts.amountInvalid), { statusCode: 400 });
  }
  if (entries.length > RETURN_WORKSPACE.maxLines) {
    throw Object.assign(new Error(RETURN_WORKSPACE.texts.tooManyLines.replace('{max}', String(RETURN_WORKSPACE.maxLines))), { statusCode: 400 });
  }
  return {
    product_record_id: productRecordId,
    number: String(input.number || '').trim(),
    item_no: String(input.itemNo || input.item_no || '').trim(),
    color: String(input.color || '').trim(),
    supplier_record_id: String(input.supplierRecordId || input.supplier_record_id || '').trim(),
    supplier_name: String(input.supplierName || input.supplier_name || '').trim(),
    stock_total: Number.isFinite(Number(input.stockTotal ?? input.stock_total)) ? Number(input.stockTotal ?? input.stock_total) : null,
    entries,
    amount_cents: amountCents,
    amount_source: input.amountSource === 'auto' ? 'auto' : 'manual',
    return_reason: String(input.returnReason || input.return_reason || '').slice(0, RETURN_WORKSPACE.reasonMaxLength),
  };
};

const createWorkbenchReturnWorkspaceService = (options = {}) => {
  let gateway = options.gateway || null;
  const gatewayOf = () => {
    if (!gateway) gateway = new V1BitableGateway();
    return gateway;
  };
  const longDraftStore = options.longDraftStore || createReturnLongDraftStore();
  const multiConfig = options.multiItemOrderConfig || resolveMultiItemOrderConfig();
  let scanPageService = options.scanPageService || null;
  let writeService = options.writeService || null;
  let engine = options.engine || null;
  // 下架执行（与销售/扫码退货同一个服务；用例可注入替身）。
  const delistRunner = createDelistAfterSubmit({ delistPort: options.delistPort || null });

  const resolveScanPage = () => {
    if (!scanPageService) {
      scanPageService = createScanPageService(gatewayOf(), { config: SCAN_PAGE, startSnapshot: false });
    }
    return scanPageService;
  };
  const resolveWrite = () => {
    if (!writeService) {
      writeService = createScanWriteService({
        gateway: gatewayOf(),
        config: SCAN_WRITE,
        // ⭐ 2026-12-07（业务负责人）：「退货单没生成」——把**扫码页那同一份**出图装配件接过来，
        //   不另写。没有它 ⇒ purchaseReturnService 的 webhooks 恒为空 ⇒ no_image_pipeline。
        purchaseReturnOptions: resolvePurchaseReturnImageOptions({
          gateway: gatewayOf(),
          config: SCAN_WRITE.purchaseReturn && SCAN_WRITE.purchaseReturn.imageDelivery,
        }),
      });
    }
    return writeService;
  };
  const resolveEngine = () => {
    if (!engine) {
      const service = resolveWrite();
      const writers = service.multiItemWriters();
      const base = createMultiItemOrderService({
        sessions: service.sessions, config: multiConfig,
        writers: {},
      });
      engine = createMultiItemOrderService({
        sessions: service.sessions, config: multiConfig,
        writers: base.resolveWriters({ purchaseReturn: writers.purchaseReturn }),
      });
    }
    return engine;
  };

  const getDraft = async (openId) => {
    const row = await longDraftStore.get(openId);
    const pending = row?.multi_items?.[pendingKey] || {};
    const items = (Array.isArray(pending.items) ? pending.items : []).map(publicItem);
    return {
      items,
      // 🔴 2026-12-07：扫码退货的当前页草稿（return_draft）已无写入方，不再回给页面。
      totalQuantity: items.reduce((sum, item) => sum + item.entries.reduce((n, entry) => n + (entry.quantity || 0), 0), 0),
      totalAmountCents: items.reduce((sum, item) => sum + (Number.isInteger(item.amountCents) ? item.amountCents : 0), 0),
      maxItems: RETURN_WORKSPACE.maxItems,
      maxLines: RETURN_WORKSPACE.maxLines,
    };
  };

  const addItem = async (openId, input) => {
    const item = normalizeItem(input);
    // ⭐ 2026-12-07（业务负责人）：服务端**同步**校验，规则逐条复用 `config/returnEntryRules`
    //   （尺码认不出 / 数量不在 1~maxQuantity / 空单）——不另写规则、人话也同一句。
    const violation = purchaseEntryViolation({ entries: item.entries, chain: 'purchase_return' });
    if (violation) {
      throw Object.assign(new Error(violation.message), { statusCode: 400, code: violation.code });
    }
    await longDraftStore.update(openId, (current) => {
      const orders = { ...(current.multi_items || {}) };
      const entry = { ...(orders[pendingKey] || {}) };
      const items = Array.isArray(entry.items) ? entry.items.slice() : [];
      const at = items.findIndex((row) => String(row.product_record_id) === item.product_record_id);
      if (at >= 0) items[at] = item; else items.push(item);
      if (items.length > RETURN_WORKSPACE.maxItems) {
        throw Object.assign(new Error(RETURN_WORKSPACE.texts.tooManyItems.replace('{max}', String(RETURN_WORKSPACE.maxItems))), { statusCode: 400 });
      }
      if (items.reduce((sum, row) => sum + (Array.isArray(row.entries) ? row.entries.length : 0), 0) > RETURN_WORKSPACE.maxLines) {
        throw Object.assign(new Error(RETURN_WORKSPACE.texts.tooManyLines.replace('{max}', String(RETURN_WORKSPACE.maxLines))), { statusCode: 400 });
      }
      entry.items = items;
      orders[pendingKey] = entry;
      return { multi_items: orders };
    });
    return getDraft(openId);
  };

  const removeItem = async (openId, productRecordId) => {
    const wanted = String(productRecordId || '').trim();
    await longDraftStore.update(openId, (current) => {
      const orders = { ...(current.multi_items || {}) };
      const entry = { ...(orders[pendingKey] || {}) };
      entry.items = (Array.isArray(entry.items) ? entry.items : []).filter((item) => String(item.product_record_id) !== wanted);
      orders[pendingKey] = entry;
      return { multi_items: orders };
    });
    return getDraft(openId);
  };

  const clear = async (openId) => {
    await longDraftStore.update(openId, (current) => {
      const orders = { ...(current.multi_items || {}) };
      delete orders[pendingKey];
      return { multi_items: orders };
    });
    return getDraft(openId);
  };

  const loadProduct = async (productRecordId, requestId = '') => {
    const id = String(productRecordId || '').trim();
    if (!id) throw Object.assign(new Error(RETURN_WORKSPACE.texts.productMissing), { statusCode: 400 });
    const view = await resolveScanPage().lookup({ recordId: id, requestId });
    if (!view?.found) throw Object.assign(new Error(RETURN_WORKSPACE.texts.productMissing), { statusCode: 404 });
    return {
      productRecordId: id, number: view.number || '', itemNo: view.item_no || '', color: view.color || '',
      supplierRecordId: view.supplier_record_id || '', supplierName: view.supplier_name || '',
      costAmount: Number.isFinite(Number(view.cost_amount)) ? Number(view.cost_amount) : null,
      rows: (view.rows || []).filter((row) => !row.unknown_size && Number(row.total) > 0)
        .map((row) => ({ size: String(row.size_text), total: Number(row.total) })),
    };
  };

  const setOrderAmount = async (openId, orderKey, amount) => {
    const service = resolveWrite();
    const { store, idOf } = service.sessions;
    const ordersField = multiConfig.session.ordersField;
    await store.update(idOf(openId), (session) => {
      const orders = { ...(session?.[ordersField] || {}) };
      // 2026-12-07：不再「只有订单行已存在才写」——金额必须落得进去（否则批次「货单金额」恒为 0）。
      orders[orderKey] = { ...(orders[orderKey] || {}), order_amount: String(amount || '').trim() };
      return { [ordersField]: orders };
    });
  };

  /**
   * 提交退货。
   *
   * ⭐ 2026-12-07（业务负责人）：把「卖完下架」接回**销售/扫码退货共用的那套**：
   *   · 判据 = `stockDelistCandidates.soldOutCandidates`（不再另写一份）
   *   · 未确认下架时**不写库**，先回 `needsDelist` + 候选（页面弹勾选框，默认全选）
   *   · 确认后照常提交；提交成功再按选中的 recordId 走 `ProductDelistAsyncService`（与销售同一条）
   *   · 合计金额**按每行 amountCents 求和后显式传入**（原来读的是 snake_case 的
   *     `item.amount_cents`，而 items 是 publicItem 形状 ⇒ 恒等于 0，批次「货单金额」就这样丢了）
   */
  const submit = async (openId, {
    requestId = '', submitKey = '', delistConfirmed = false, delistProductIds = [],
  } = {}) => {
    const draft = await getDraft(openId);
    if (!draft.items.length) throw Object.assign(new Error(RETURN_WORKSPACE.texts.submitMissing), { statusCode: 400 });
    // 提交再核一遍（草稿可能来自旧版本 / 直接调接口）——同一套规则，命中 ⇒ 400 + 零写入。
    for (const item of draft.items) {
      const violation = purchaseEntryViolation({ entries: item.entries, chain: 'purchase_return' });
      if (violation) throw Object.assign(new Error(violation.message), { statusCode: 400, code: violation.code });
    }
    const candidates = soldOutCandidates(draft.items.flatMap((item) => (Array.isArray(item.entries) ? item.entries : [])
      .map((entry) => ({ productRecordId: item.productRecordId, snapshotCount: item.stockTotal, qty: entry.quantity }))));
    if (candidates.length && delistConfirmed !== true) {
      return {
        ok: false,
        needsDelist: true,
        candidates: candidates.map((candidate) => ({
          productRecordId: candidate.productRecordId,
          number: candidate.productRecordId,
          qty: candidate.qty,
          snapshotCount: candidate.snapshotCount,
        })),
        texts: DELIST_TEXTS,
      };
    }
    const groups = groupItemsBySupplier(draft.items);
    const baseKey = String(submitKey || requestId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '_');
    const engineInstance = resolveEngine();
    const runSubmit = async () => {
      const batches = [];
      const failures = [];
      for (let index = 0; index < groups.length; index += 1) {
        const group = groups[index];
        const orderKey = `return_ws_${String(openId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}_${baseKey.slice(0, 40)}_${group.key}`;
        try {
          const opened = await engineInstance.openDraft({ openId, chain: 'return', orderKey, requestId });
          if (!opened.ok) throw new Error(opened.message || RETURN_WORKSPACE.texts.submitFailed);
          const amountCents = group.items.reduce((sum, item) => sum
            + (Number.isInteger(item.amountCents) ? item.amountCents
              : (Number.isInteger(item.amount_cents) ? item.amount_cents : 0)), 0);
          await setOrderAmount(openId, orderKey, String(amountCents / 100));
          for (const item of group.items) {
            const added = await engineInstance.addItem({ openId, chain: 'return', orderKey, item: engineItemOf(item), requestId });
            if (!added.ok) throw new Error(added.message || RETURN_WORKSPACE.texts.submitFailed);
          }
          const result = await engineInstance.submitDraft({ openId, chain: 'return', orderKey, submitKey: orderKey, requestId });
          if (!result.ok) throw new Error(result.message || RETURN_WORKSPACE.texts.submitFailed);
          batches.push({ orderKey, supplierRecordId: group.supplierRecordId, summary: result.summary || {} });
        } catch (error) {
          failures.push({ supplierRecordId: group.supplierRecordId, error: String(error?.message || error) });
        }
      }
      if (failures.length) {
        const error = new Error(failures.length === groups.length ? RETURN_WORKSPACE.texts.submitFailed : RETURN_WORKSPACE.texts.submitPartial);
        error.statusCode = 502;
        error.batches = batches;
        error.failures = failures;
        throw error;
      }
      await clear(openId);
      const delisted = await delistRunner(String(submitKey || requestId), delistProductIds);
      return { ok: true, batches, delisted };
    };
    const background = createReturnBackgroundScheduler();
    background.scheduleCustomRest({
      chain: 'return',
      requestId,
      submitKey: String(submitKey || requestId || ''),
      context: { openId },
      jobMeta: { ownerOpenId: openId, batchNo: '' },
      run: runSubmit,
      markFailed: async ({ result, error }) => {
        const message = String(result?.message || error?.message || '').trim();
        if (!message) return;
        try {
          await longDraftStore.update(openId, (current) => ({ ...(current || {}), last_error: message }));
        } catch (markError) {
          logWarn('scan.purchase_return.mark_failed.write_failed', { error: String(markError?.message || markError).slice(0, 200) });
        }
      },
    });
    return { ok: true, queued: true };
  };


  return { getDraft, addItem, removeItem, clear, loadProduct, submit };
};

module.exports = { createWorkbenchReturnWorkspaceService };