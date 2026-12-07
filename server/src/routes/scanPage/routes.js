'use strict';

/**
 * 扫码页路由注册（P4-2c/d）：public / GET 页面 / POST 动作 / 兜底错误，四组分别安装。
 */
const { installScanPagePublicRoutes } = require('./public');
const { installScanPageGetRoutes } = require('./pages');
const { installScanPageActionRoutes } = require('./actionRoutes');
const { installScanPageErrorRoutes } = require('./errors');

const installScanPageRoutes = ({ router, ctx }) => {
  const {
    DEFAULT_REALM, arrival, backTargetFor, buildPaymentRows, candidatePaymentMethods,
    config, fillWriteText, invalidateLiveInventorySnapshot, logError, logInfo,
    logRendered, logWarn, markRealmUsed, openIdOf,
    postActionFor, realmOfAction, renderMinimalPage,
    respondWriteFailure, scanTargetOf, sendHtml, sessionIdOf,
    writeConfig, writeService,
  } = ctx;

  const {
    buildWriteContext, loadPendingBatches, invalidateInventorySnapshot: invalidateFlowSnapshot,
  } = require('./flowHelpers').createFlowHelpers({
    DEFAULT_REALM, arrival, backTargetFor, buildPaymentRows, candidatePaymentMethods,
    config, fillWriteText, invalidateLiveInventorySnapshot, logError, logInfo,
    logRendered, logWarn, markRealmUsed,
    openIdOf: sessionIdOf, postActionFor, realmOfAction,
    renderMinimalPage, respondWriteFailure, router,
    scanTargetOf, sendHtml, writeConfig, writeService,
  });
  const routeCtx = {
    ...ctx, buildWriteContext, loadPendingBatches,
    invalidateInventorySnapshot: invalidateFlowSnapshot,
    ROUTE_PATTERNS: [config.route.recordPath].filter(Boolean),
  };

  installScanPagePublicRoutes({ router, ctx: routeCtx });
  installScanPageGetRoutes({ router, ctx: routeCtx });
  // 🔴 2026-12-07：退货草稿接口（POST /r/:id/return-draft）随扫码采购退货退场删除。
  installScanPageActionRoutes({ router, ctx: routeCtx });
  installScanPageErrorRoutes({ router, ctx: routeCtx });
};

module.exports = { installScanPageRoutes };
