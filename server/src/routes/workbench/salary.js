'use strict';

const express = require('express');
const { V1BitableGateway } = require('../../services/v1BitableGateway');
const { createSalarySettlementService } = require('../../services/salarySettlementService');
const { loadWorkbenchActor, requirePermission } = require('../../services/authorizationService');
const { canAny } = require('../../config/permissions');
const { SALARY_TEXTS } = require('../../config/workbenchSalary');
const { logInfo, logError } = require('../../utils/logger');

const createWorkbenchSalaryRoutes = ({ options = {} } = {}) => {
  const router = express.Router();
  const gateway = options.gateway || new V1BitableGateway();
  const service = options.salaryService || createSalarySettlementService({ gateway });
  router.use(loadWorkbenchActor({ gateway }));

  router.get('/', async (req, res) => {
    try {
      const actor = req.workbenchActor;
      const readAll = canAny(actor.roleNames, 'salary.read.all');
      const readSelf = canAny(actor.roleNames, 'salary.read.self');
      if (!readAll && !readSelf) return res.status(403).json({ success: false, error: SALARY_TEXTS.forbidden });
      const staffRecordId = readAll ? (req.query.staffRecordId || null) : actor.recordId;
      const settlements = await service.listSettlements({ staffRecordId });
      return res.json({ success: true, canSettle: canAny(actor.roleNames, 'salary.settle'), settlements });
    } catch (error) {
      logError('workbench.salary.list.failed', { error: error.message });
      return res.status(502).json({ success: false, error: error.message });
    }
  });

  router.get('/employees', requirePermission('salary.settle'), async (req, res) => {
    try {
      return res.json({ success: true, employees: await service.listEmployees() });
    } catch (error) {
      logError('workbench.salary.employees.failed', { error: error.message });
      return res.status(502).json({ success: false, error: error.message });
    }
  });

  router.get('/preview', requirePermission('salary.settle'), async (req, res) => {
    try {
      return res.json({ success: true, ...await service.preview({
        staffRecordId: req.query.staffRecordId, start: req.query.start, end: req.query.end,
      }) });
    } catch (error) {
      logError('workbench.salary.preview.failed', { error: error.message });
      return res.status(error.statusCode || 502).json({ success: false, error: error.message });
    }
  });

  router.post('/settlements', requirePermission('salary.settle'), async (req, res) => {
    try {
      const settlement = await service.createSettlement({
        staffRecordId: req.body?.staffRecordId,
        start: req.body?.start,
        end: req.body?.end,
        deduction: req.body?.deduction,
        deductionNote: req.body?.deductionNote,
      });
      logInfo('workbench.salary.settlement.created', {
        record_id: settlement.recordId, staff_record_id: settlement.staffRecordId,
        period_start: settlement.periodStart, period_end: settlement.periodEnd,
        days: settlement.days, gross_amount: settlement.grossAmount,
        deduction: settlement.deduction, net_amount: settlement.netAmount,
      });
      return res.status(201).json({ success: true, settlement });
    } catch (error) {
      logError('workbench.salary.settlement.failed', { error: error.message });
      return res.status(error.statusCode || 502).json({ success: false, error: error.message });
    }
  });

  return router;
};

module.exports = { createWorkbenchSalaryRoutes };
