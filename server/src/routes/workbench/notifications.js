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

  const visibleItem = async (req, id) => {
    const openId = String(req.workbenchUser?.open_id || '').trim();
    const name = String(req.workbenchUser?.name || '').trim();
    const superAdmin = await isSuperAdmin(openId, name);
    return store().listFor({ openId, name, isSuperAdmin: superAdmin, limit: WORKBENCH_NOTIFICATIONS.maxEntries })
      .find((item) => String(item.id) === String(id)) || null;
  };

  router.get('/', async (req, res) => {
    const openId = String(req.workbenchUser?.open_id || '').trim();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const name = String(req.workbenchUser?.name || '').trim();
    const superAdmin = await isSuperAdmin(openId, name);
    const items = store().listFor({ openId, name, isSuperAdmin: superAdmin, limit }).map((item) => ({
      ...item,
      images: (item.images || []).map((image, index) => ({
        name: image.name,
        url: '/api/workbench/notifications/' + encodeURIComponent(item.id) + '/images/' + index,
      })),
    }));
    res.json({
      success: true,
      superAdmin,
      unread: store().unreadCount({ openId, name, isSuperAdmin: superAdmin }),
      items,
    });
  });

  router.get('/:id/images/:index', async (req, res) => {
    try {
      const item = await visibleItem(req, req.params.id);
      const image = item && (item.images || [])[Number(req.params.index)];
      if (!image) return res.status(404).json({ success: false });
      const file = require('node:path').join(store().imageDirOf(item.id), String(image.file || ''));
      if (!require('node:fs').existsSync(file)) return res.status(404).json({ success: false });
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.sendFile(file);
    } catch (_) {
      return res.status(404).json({ success: false });
    }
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