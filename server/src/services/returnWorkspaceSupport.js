'use strict';

/**
 * 退货工作台的「卖完下架 + 后台那一跑」两件共用件（2026-12-07 从 service 拆出）。
 * 为什么单独一个文件：`workbenchReturnWorkspaceService` 是**存量超限件**，只许变小；
 * 这两段都有独立口径（与销售/扫码退货共用同一套判据与下架服务）。
 */
const { SCAN_PAGE } = require('../config/scanPage');
const { SCAN_WRITE } = require('../config/scanWrite');
const { logWarn } = require('../utils/logger');
const { createPurchaseWriteBackgroundService } = require('./purchaseWriteBackgroundService');
const { createAsyncJobPurchaseRunner } = require('./asyncJobPurchaseRunner');

/** 下架确认层的三句人话：**与扫码页同一份配置**（`config/scanPage` 的 delistConfirm*）。 */
const DELIST_TEXTS = Object.freeze({
  title: String(SCAN_PAGE.delistConfirmTitle || ''),
  body: String(SCAN_PAGE.delistConfirmBody || ''),
  row: String(SCAN_PAGE.delistConfirmRow || ''),
  yesLabel: String(SCAN_PAGE.delistConfirmYes || ''),
  noLabel: String(SCAN_PAGE.delistConfirmNo || ''),
});

/** 提交成功之后按勾选的货品下架（与销售/扫码退货同一个服务；失败只记 warn）。 */
const createDelistAfterSubmit = ({ delistPort = null } = {}) => async (submitKey, ids) => {
  const wanted = (Array.isArray(ids) ? ids : []).map((id) => String(id || '').trim()).filter(Boolean);
  if (!wanted.length) return [];
  const done = [];
  try {
    let service = delistPort || null;
    if (!service) {
      const { V1BitableGateway } = require('./v1BitableGateway');
      const { getAsyncJobService } = require('./asyncJobRuntime');
      const { createProductDelistAsyncService } = require('./productDelistAsyncService');
      service = createProductDelistAsyncService({ gateway: new V1BitableGateway(), asyncJobs: getAsyncJobService() });
    }
    for (const recordId of wanted) {
      try {
        await service.submit({ recordId, allowNoSample: true, submitKey: `${submitKey}:delist:${recordId}` });
        done.push(recordId);
      } catch (error) {
        logWarn('product.delist.after_return_ws.failed', { record_id: recordId, error: String(error?.message || error).slice(0, 200) });
      }
    }
  } catch (error) {
    logWarn('product.delist.after_return_ws.unavailable', { error: String(error?.message || error).slice(0, 200) });
  }
  return done;
};

/** 采购共用的「后台那一跑」调度器（页面不等它；失败出统一卡片 + 落 last_error）。 */
const createReturnBackgroundScheduler = () => {
  let asyncJob = null;
  try { asyncJob = require('./asyncJobRuntime').getAsyncJobService(); } catch (error) { asyncJob = null; }
  const jobRunner = createAsyncJobPurchaseRunner({ asyncJob });
  return createPurchaseWriteBackgroundService({
    runRest: async () => ({ ok: false, message: 'runRest_not_used' }),
    purchaseAsync: SCAN_WRITE.purchaseAsync || {},
    config: { events: {}, texts: {}, timing: {} },
    jobRunner,
  });
};

module.exports = { DELIST_TEXTS, createDelistAfterSubmit, createReturnBackgroundScheduler };