'use strict';

/** 工作台站内通知接口（2026-12-13）。鉴权沿用工作台那道 requireWorkbenchAccess。 */
const express = require('express');
const { WORKBENCH_NOTIFICATIONS } = require('../../config/workbenchNotifications');
const { getSharedWorkbenchNotificationService } = require('../../services/workbenchNotificationService');
const { StaffDirectoryService } = require('../../services/staffDirectoryService');

const createWorkbenchNotificationRoutes = ({ gateway = null, inbox = null, staffDirectory = null } = {}) => {
  const router = express.Router();
  const store = () => inbox || getSharedWorkbenchNotificationService();
  const directory = () => staffDirectory || new StaffDirectoryService({
    gateway: gateway || new (require('../../services/v1BitableGateway').V1BitableGateway)(),
  });
  const isSuperAdmin = async (openId) => {
    try {
      const staff = await directory().findActor(openId);
      return Boolean(staff && Array.isArray(staff.roleNames)
        && staff.roleNames.includes(WORKBENCH_NOTIFICATIONS.superAdminRoleName));
    } catch (_) {
      return false;
    }
  };

  router.get('/', async (req, res) => {
    const openId = String(req.workbenchUser?.open_id || '').trim();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const superAdmin = await isSuperAdmin(openId);
    res.json({
      success: true,
      superAdmin,
      unread: store().unreadCount({ openId, isSuperAdmin: superAdmin }),
      items: store().listFor({ openId, isSuperAdmin: superAdmin, limit }),
    });
  });

  router.post('/read', (req, res) => {
    const openId = String(req.workbenchUser?.open_id || '').trim();
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const all = req.body?.all === true;
    const changed = store().markRead({ openId, ids, all });
    res.json({ success: true, changed });
  });

  return router;
};

module.exports = { createWorkbenchNotificationRoutes };