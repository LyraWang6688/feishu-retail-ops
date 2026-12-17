'use strict';

/** 工作台站内通知接口（2026-12-13）。鉴权沿用工作台那道 requireWorkbenchAccess。 */
const express = require('express');
const { WORKBENCH_NOTIFICATIONS } = require('../../config/workbenchNotifications');
const { getSharedWorkbenchNotificationService } = require('../../services/workbenchNotificationService');
const { resolveActor } = require('../../services/authorizationService');
const crypto = require('node:crypto');
const fs = require('node:fs');
const nodePath = require('node:path');

const imageTokenSecret = () => String(process.env.LARK_WEB_SESSION_SECRET || '').trim();
const imageTokenSig = (id, index, exp) => crypto.createHmac('sha256', imageTokenSecret())
  .update(`${id}:${index}:${exp}`).digest('base64url');
/** 给飞书原生 downloadFile（不带登录 cookie）用的短时下载票：30 分钟。 */
const issueImageDownloadToken = (id, index, now = Date.now()) => {
  if (!imageTokenSecret()) return '';
  const exp = Math.floor(now / 1000) + 30 * 60;
  return `${exp}.${imageTokenSig(String(id), String(index), exp)}`;
};
const verifyImageDownloadToken = (id, index, token, now = Date.now()) => {
  const secret = imageTokenSecret();
  const raw = String(token || '');
  if (!secret || !raw.includes('.')) return false;
  const [exp, sig] = raw.split('.');
  if (!(Number(exp) > Math.floor(now / 1000))) return false;
  const expected = imageTokenSig(String(id), String(index), exp);
  return sig && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
};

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
      read: Array.isArray(item.readBy) && item.readBy.includes(openId || name),
      images: (item.images || []).map((image, index) => ({
        name: image.name,
        url: '/api/workbench/notifications/' + encodeURIComponent(item.id) + '/images/' + index,
        downloadUrl: '/api/workbench/notification-image/' + encodeURIComponent(item.id) + '/' + index
          + '?t=' + encodeURIComponent(issueImageDownloadToken(item.id, index)),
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

  router.post('/read', async (req, res) => {
    const openId = String(req.workbenchUser?.open_id || '').trim();
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const name = String(req.workbenchUser?.name || '').trim();
    const all = req.body?.all === true;
    const superAdmin = await isSuperAdmin(openId, name);
    const changed = store().markRead({ openId, name, ids, all, isSuperAdmin: superAdmin });
    res.json({ success: true, changed });
  });

  router.post('/clear', async (req, res) => {
    const openId = String(req.workbenchUser?.open_id || '').trim();
    const name = String(req.workbenchUser?.name || '').trim();
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const all = req.body?.all === true;
    const superAdmin = await isSuperAdmin(openId, name);
    const cleared = store().clear({ openId, name, ids, all, isSuperAdmin: superAdmin });
    res.json({ success: true, cleared });
  });

  return router;
};


/** 公开但带短时签名的图片下载路由：只给飞书 tt.downloadFile（不带 cookie）用。 */
const createWorkbenchNotificationImageRoutes = ({ inbox = null } = {}) => {
  const router = express.Router();
  const store = () => inbox || getSharedWorkbenchNotificationService();
  router.get('/:id/:index', (req, res) => {
    const { id, index } = req.params;
    if (!verifyImageDownloadToken(id, index, req.query.t)) return res.status(403).json({ success: false });
    const item = typeof store().getById === 'function' ? store().getById(id) : null;
    const image = item && (item.images || [])[Number(index)];
    if (!image) return res.status(404).json({ success: false });
    const file = nodePath.join(store().imageDirOf(item.id), String(image.file || ''));
    if (!fs.existsSync(file)) return res.status(404).json({ success: false });
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.sendFile(file);
  });
  return router;
};
module.exports = { createWorkbenchNotificationRoutes, createWorkbenchNotificationImageRoutes, issueImageDownloadToken, verifyImageDownloadToken };