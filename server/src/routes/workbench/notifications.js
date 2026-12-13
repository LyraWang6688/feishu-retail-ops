'use strict';

/** 工作台站内通知接口（2026-12-13）。鉴权沿用工作台那道 requireWorkbenchAccess。 */
const express = require('express');
const { WORKBENCH_NOTIFICATIONS } = require('../../config/workbenchNotifications');
const { getSharedWorkbenchNotificationService } = require('../../services/workbenchNotificationService');
const { resolveActor } = require('../../services/authorizationService');

const createWorkbenchNotificationRoutes = ({ gateway = null, inbox = null, staffDirectory = null } = {}) => {
  const router = express.Router();
  const store = () => inbox || getSharedWorkbenchNotificationService();
  const resolve = () => staffDirectory || {
    findActor: (openId, name) => resolveActor({
      gateway: gateway || new (require('../../services/v1BitableGateway').V1BitableGateway)(),
      openId,
      name,
    }),
  };
  const isSuperAdmin = async (openId, name) => {
    try {
      const staff = await resolve().findActor(openId, name);
      return Boolean(staff && Array.isArray(staff.roleNames)
        && staff.roleNames.includes(WORKBENCH_NOTIFICATIONS.superAdminRoleName));
    } catch (_) {
      return false;
    }
  };

  router.get('/', async (req, res) => {
    const openId = String(req.workbenchUser?.open_id || '').trim();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const name = String(req.workbenchUser?.name || '').trim();
    const superAdmin = await isSuperAdmin(openId, name);
    res.json({
      success: true,
      superAdmin,
      unread: store().unreadCount({ openId, name, isSuperAdmin: superAdmin }),
      items: store().listFor({ openId, name, isSuperAdmin: superAdmin, limit }),
    });
  });

  router.post('/read', (req, res) => {
    const openId = String(req.workbenchUser?.open_id || '').trim();
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const name = String(req.workbenchUser?.name || '').trim();
    const all = req.body?.all === true;
    const changed = store().markRead({ openId, name, ids, all });
    res.json({ success: true, changed });
  });

  return router;
};

module.exports = { createWorkbenchNotificationRoutes };