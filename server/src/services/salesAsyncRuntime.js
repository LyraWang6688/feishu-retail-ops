'use strict';

const { getSharedSalesOrderNoCache } = require('./salesOrderNoCache');
const { createSalesAsyncWorker } = require('./salesAsyncWorker');
const { getAsyncJobService } = require('./asyncJobRuntime');

/**
 * 异步销售的运行时装配（单号缓存 + worker）。放在这里是为了让 `routes/scanPage/index.js`
 * 保持薄壳、不触碰它的 1800 行门禁；行为仍是：开关开着才创建，worker 启动不阻塞服务。
 */
const createSalesAsyncRuntime = ({ gateway, writeService, config, options = {}, logError } = {}) => {
  // ⭐ 2026-12-04：与留存款抵扣共用同一份取号器（取号即预占，提交时 0 次飞书）。
  const orderNoCache = options.salesOrderNoCache || getSharedSalesOrderNoCache({ gateway });
  if (!writeService) {
    return { orderNoCache, worker: null };
  }
  // #948：统一异步任务（重试 / 失败通知发运营群）。用例可 `options.asyncJobs` 注入或置 null。
  const asyncJobs = options.asyncJobs !== undefined ? options.asyncJobs : getAsyncJobService();
  // ⭐ 2026-11-17：销售 job 成功后，若她点过「打印」，由后端把打印意图入队（与库存调整/验收同形）。
  //   lazy require：只在真的成功收口时才加载库存打印意图件，避免扫描页启动路径变重。
  const onSettled = options.printIntentSettled === false || !asyncJobs
    ? null
    : (input) => Promise.all([
      require('./inventoryPrintIntentRuntime').getInventoryPrintIntentService().flush(input.jobId),
      // 库存成功后再执行“清零下架”意图；没有意图时 flush 只读 job 返回 no_intent。
      require('./stockDelistIntentRuntime').getStockDelistIntentService().flush(input.jobId),
      // 销售真正写成功后才删对应草稿。
      (async () => {
        const draftId = String(input.job?.payload?.draft_id || '').trim();
        const owner = String(input.job?.owner_open_id || input.job?.payload?.open_id || '').trim();
        if (draftId && owner) await require('./salesDraftRuntime').getSalesDraftService().remove({ openId: owner, draftId });
      })(),
    ]);
  const worker = options.salesAsync || createSalesAsyncWorker({
    gateway, writeService, asyncJobs, onSettled,
  });
  if (typeof worker.start === 'function') {
    setImmediate(() => { worker.start().catch((error) => logError('scan.sale.async.start_failed', { error: String(error?.message || error) })); });
  }
  return { orderNoCache, worker };
};

module.exports = { createSalesAsyncRuntime };
