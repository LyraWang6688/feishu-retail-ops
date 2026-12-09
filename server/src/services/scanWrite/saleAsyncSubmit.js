'use strict';

/**
 * 销售异步提交的共用件（2026-11-18，从资金页 `payment.js` 抽出，行为不变）。
 *
 * 资金页和「货品页 0 元直达」都调它：
 *   资金页：lines = 她填的明细，payments = 她填的收款行
 *   0 元直达：lines = 草稿明细（全 0），payments = []
 *
 * 本件只负责：buildSalePayload → salesAsync.enqueue → completeSale → 打印轻页。
 * 不碰路由、不写页面、不自己判断金额。
 */
const { buildSalePayload } = require('../salesPayload');
const { SOURCES } = require('../../config/labelPrintQueue');
const { getPrintPromptService } = require('../printPromptRuntime');
const { printPromptUrlOf } = require('../printPromptService');
const { submitToastUrl } = require('../../utils/submitToast');
const { logInfo, logWarn, logError } = require('../../utils/logger');
const { ASYNC_JOB_TYPES } = require('../../config/asyncJobs');
const { getStockDelistIntentService } = require('../stockDelistIntentRuntime');
const { STOCK_DELIST } = require('../../config/stockDelist');
const { SCAN_WRITE } = require('../../config/scanWrite');

/**
 * 2026-12-09：把资金页的 `gifts_json` 解析成 `[{ recordId, quantity }]`（结构化赠品）。
 *
 *   · 坏 JSON / 不是数组 ⇒ 当成「没有结构化赠品」：销售照常，只是**不写**「赠品管理」；
 *   · 同一个配品出现多行 ⇒ 数量相加（一件赠品一行，不重复建行）；
 *   · 行数 / 每行数量上限走 `SCAN_WRITE.sale.giftRowsMax` / `giftQuantityMax`（配置先行，不写死）；
 *   · 只认 `recordId`：`name:<名称>`（草稿里按名字恢复、但查不到配品的行）**不猜 id** ⇒ 丢掉。
 */
const parseGiftsJson = (raw) => {
  let list;
  try { list = JSON.parse(String(raw || '[]')); } catch (error) { return []; }
  if (!Array.isArray(list)) return [];
  const maxRows = Number(SCAN_WRITE.sale.giftRowsMax) || 20;
  const maxQty = Number(SCAN_WRITE.sale.giftQuantityMax) || 99;
  const merged = new Map();
  for (const row of list) {
    const recordId = String(row?.recordId ?? row?.record_id ?? '').trim();
    if (!recordId || recordId.indexOf('name:') === 0) continue;
    const qty = Math.floor(Number(row?.quantity));
    if (!Number.isFinite(qty) || qty <= 0) continue;
    merged.set(recordId, Math.min(maxQty, (merged.get(recordId) || 0) + qty));
  }
  return [...merged.entries()].slice(0, maxRows).map(([recordId, quantity]) => ({ recordId, quantity }));
};

/**
 * 本单涉及的鞋类货品（去重；配品/没有 product_record_id 的不进打印页）。
 * 一行 = 一个货品；同款多尺码只留一行。
 */
const salePrintProductsOf = (lines = [], extra = null) => {
  const map = new Map();
  const add = (line) => {
    const recordId = String(line?.product_record_id || line?.productRecordId || '').trim();
    if (!recordId || line?.kind === 'accessory') return;
    if (map.has(recordId)) return;
    map.set(recordId, {
      recordId,
      itemNo: String(line?.item_no || '').trim(),
      color: String(line?.color || '').trim(),
      number: String(line?.number || '').trim(),
    });
  };
  for (const line of Array.isArray(lines) ? lines : []) add(line);
  if (extra) add(extra);
  return [...map.values()];
};

/**
 * @param {object} input
 * @param {object} input.salesAsync         销售异步 worker（必须有 `enqueue`）
 * @param {object} input.writeService       扫码写服务（用 `sessions.completeSale`）
 * @param {string} input.openId
 * @param {string} input.submitKey
 * @param {string} input.orderNo
 * @param {string} [input.gift]
 * @param {Array}  input.lines              `buildSalePayload` 的行形状
 * @param {Array}  [input.payments]
 * @param {string} [input.tapId]
 * @param {Array}  [input.printProducts]    不传则按 lines 现算
 * @param {string} [input.requestId]
 * @returns {Promise<{ok:boolean,status?:number,code?:string,errors?:Array,jobId?:string,orderNo?:string,printPromptUrl?:string,reused?:boolean,lineCount?:number,paymentCount?:number}>}
 */
const enqueueSaleAsync = async ({
  salesAsync, writeService, openId, submitKey, orderNo, gift = '', remark = '', accessory = '', accessoryTotalCents = 0, accessoryRows = [],
  lines = [], payments = [], tapId = '', printProducts = null, requestId = '', delistProductIds = [], gifts = [],
} = {}) => {
  if (!salesAsync || typeof salesAsync.enqueue !== 'function') {
    return { ok: false, status: 503, code: 'async_disabled', errors: [] };
  }
  const built = buildSalePayload({ openId, orderNo, gift, remark, accessory, accessoryTotalCents, accessoryRows, lines, payments });
  if (!built.ok) {
    logWarn('scan.sale.async.invalid_payload', { request_id: requestId, errors: built.errors });
    return { ok: false, status: 400, code: 'invalid_payload', errors: built.errors };
  }
  let draftId = '';
  try {
    const current = await writeService.sessions.get(openId);
    draftId = String(current?.sale?.draft_id || '').trim();
  } catch (error) { /* 草稿关联读失败不阻塞销售 */ }
  if (draftId) built.payload.draft_id = draftId;
  // 2026-12-09：结构化赠品随任务**冻结**下发 —— 销售写库成功后由 worker 逐件写「赠品管理」；
  //   写赠品失败**不影响销售**（worker 里只记 warn），所以这一步不参与 buildSalePayload 的校验。
  if (Array.isArray(gifts) && gifts.length) built.payload.gifts = gifts;
  const enqueued = await salesAsync.enqueue({
    submitKey: String(submitKey || ''),
    payload: built.payload,
    tapId: String(tapId || ''),
  });
  if (!enqueued.ok) {
    logError('scan.sale.async.enqueue_failed', { request_id: requestId, errors: enqueued.errors });
    return { ok: false, status: 500, code: 'enqueue_failed', errors: enqueued.errors };
  }
  // ⭐ 入队后必须轮换本单的 submit_key（completeSale 会 lines/order_no 归零、seq +1）。
  await writeService.sessions.completeSale(openId, {
    key: String(submitKey || ''),
    result: { job_id: enqueued.job?.job_id, order_no: orderNo },
  });
  const saleJobId = String(enqueued.job?.job_id || '').trim();
  logInfo('scan.sale.async.enqueued', {
    request_id: requestId,
    job_id: saleJobId,
    tap_id: tapId || undefined,
    order_no: orderNo,
    line_count: lines.length,
    payment_count: payments.length,
    reused: enqueued.created === false,
  });
  const delistIds = [...new Set((Array.isArray(delistProductIds) ? delistProductIds : [])
    .map((id) => String(id || '').trim()).filter(Boolean))];
  logInfo('scan.sale.delist_selection', {
    request_id: requestId, job_id: saleJobId, line_count: lines.length,
    delist_ids: delistIds.join(','), delist_count: delistIds.length,
  });
  if (saleJobId && delistIds.length) {
    try {
      await getStockDelistIntentService().request({
        jobId: saleJobId, ownerOpenId: openId,
        productRecordIds: delistIds, expectedType: ASYNC_JOB_TYPES.SALES,
      });
    } catch (error) {
      logWarn('stock.delist.intent.request_failed', {
        job_id: saleJobId, error: String(error?.message || error).slice(0, 300),
      });
    }
  }
  const products = Array.isArray(printProducts) ? printProducts : salePrintProductsOf(lines);
  // 用户选了“全部下架”时，不进入打印页；仍有其他未下架货品时，只打印剩余货品。
  const stockAfter = new Map();
  for (const line of Array.isArray(lines) ? lines : []) {
    const id = String(line.product_record_id || line.productRecordId || '').trim();
    if (!id || line.kind === 'accessory') continue;
    const stock = Number(line.stock_total);
    if (!Number.isFinite(stock)) continue;
    stockAfter.set(id, (stockAfter.get(id) ?? stock) - 1);
  }
  const printableProducts = products.filter((product) => {
    const id = String(product.recordId || product.productRecordId || '');
    if (STOCK_DELIST.print.excludeDelisted && delistIds.includes(id)) return false;
    if (STOCK_DELIST.print.excludeZeroStock && stockAfter.has(id) && stockAfter.get(id) <= 0) return false;
    return true;
  });
  let printPromptUrl = '';
  if (saleJobId && printableProducts.length) {
    const prompt = getPrintPromptService().create({
      kind: 'sale',
      source: SOURCES.sale,
      operationId: saleJobId,
      ownerOpenId: openId,
      products: printableProducts,
      returnUrl: submitToastUrl({ orderNo }),
    });
    if (prompt) printPromptUrl = printPromptUrlOf(prompt.token);
  }
  return {
    ok: true,
    jobId: saleJobId,
    orderNo,
    printPromptUrl,
    reused: enqueued.created === false,
    lineCount: lines.length,
    paymentCount: payments.length,
  };
};

module.exports = { enqueueSaleAsync, salePrintProductsOf, parseGiftsJson };
