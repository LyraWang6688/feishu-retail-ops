'use strict';

/**
 * 工作台「销售 → 客户往来」只读列表 + 客户姓名补录。
 * 鉴权 / no-store 由父 router 统一加。
 */
const express = require('express');
const { createCustomerFundsService } = require('../../services/customerFundsService');
const { CUSTOMER_FUNDS_TABLE } = require('../../config/customerFunds');
const { logError } = require('../../utils/logger');

const createWorkbenchCustomerFundsRoutes = ({ options = {} } = {}) => {
  const router = express.Router();
  let service = options.customerFunds || null;
  const resolveService = () => {
    if (!service) service = createCustomerFundsService({ gateway: options.gateway });
    return service;
  };

  router.get('/customer-funds', async (req, res) => {
    try {
      return res.json({ success: true, ...(await resolveService().list()) });
    } catch (error) {
      logError('workbench.customer_funds.list.failed', { request_id: req.requestId, error: error.message });
      return res.status(502).json({ success: false, error: CUSTOMER_FUNDS_TABLE.texts.listFailed });
    }
  });

  router.patch('/customer-funds/:recordId/customer', async (req, res) => {
    try {
      const result = await resolveService().updateCustomer(req.params.recordId, req.body?.customer);
      return res.json({ success: true, ...result });
    } catch (error) {
      const status = error.statusCode === 400 ? 400 : error.statusCode === 404 ? 404 : 502;
      logError('workbench.customer_funds.update.failed', {
        request_id: req.requestId, record_id: req.params.recordId, error: error.message,
      });
      return res.status(status).json({ success: false, error: error.message || CUSTOMER_FUNDS_TABLE.texts.saveFailed });
    }
  });

  return router;
};

module.exports = { createWorkbenchCustomerFundsRoutes };
