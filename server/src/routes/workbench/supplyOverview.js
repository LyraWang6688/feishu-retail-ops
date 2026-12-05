'use strict';

/**
 * 「供应分析 → 供应总览」只读路由（从 routes/workbench/purchase.js 拆出，避免主文件超 800 行）。
 */
const { V1BitableGateway } = require('../../services/v1BitableGateway');
const { createSupplyOverviewService } = require('../../services/supplyOverviewService');
const { readPageResult } = require('../../services/pageReadRoute');
const { logError } = require('../../utils/logger');

const registerSupplyOverviewRoute = (router, { options = {} } = {}) => {
  let supplyOverview = options.supplyOverview || null;
  const resolveService = () => {
    if (!supplyOverview) {
      supplyOverview = createSupplyOverviewService({ gateway: options.gateway || new V1BitableGateway() });
    }
    return supplyOverview;
  };
  router.get('/purchase/supply-overview', async (req, res) => {
    const granularity = String(req.query.granularity || '');
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    try {
      const result = await readPageResult(
        `supply_overview:${granularity}:${from}:${to}`,
        () => resolveService().getOverview({ granularity: granularity || undefined, from, to }),
      );
      return res.json({ success: true, ...result });
    } catch (error) {
      logError('workbench.purchase.supply_overview.failed', {
        request_id: req.requestId, granularity, from, to, error: error.message,
      });
      if (error.statusCode === 400) {
        return res.status(400).json({ success: false, error: 'invalid_range', message: error.message });
      }
      return res.status(502).json({ success: false, error: 'supply_overview_failed' });
    }
  });
};

module.exports = { registerSupplyOverviewRoute };
