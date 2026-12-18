'use strict';
const crypto = require('node:crypto');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { SECURITY } = require('../config/security');
const { FIELD_SHORTCUT } = require('../config/fieldShortcut');
const { createFieldShortcutResolver } = require('../services/fieldShortcutResolver');
const { V1BitableGateway } = require('../services/v1BitableGateway');
const { logWarn } = require('../utils/logger');

const equalToken = (expected, actual) => {
  const a = Buffer.from(String(expected || ''));
  const b = Buffer.from(String(actual || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
};

const tokenFrom = (req) => {
  const header = String(req.headers?.authorization || '');
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return String(req.headers?.['x-field-shortcut-token'] || '').trim();
};

const createFieldShortcutResolverRouter = (options = {}) => {
  const router = express.Router();
  router.use(rateLimit({
    windowMs: SECURITY.rateLimit.windowMs,
    limit: FIELD_SHORTCUT.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    validate: false,
    skip: () => !SECURITY.rateLimit.enabled,
    message: { success: false, error: FIELD_SHORTCUT.texts.rateLimited },
  }));
  const resolver = options.resolver || createFieldShortcutResolver({ gateway: options.gateway || new V1BitableGateway() });
  const readToken = () => (options.token !== undefined ? String(options.token || '') : String(process.env.FIELD_SHORTCUT_RESOLVER_TOKEN || ''));

  router.post('/multi-table-link/resolve', async (req, res) => {
    const expected = readToken();
    if (!expected) return res.status(503).json({ success: false, error: FIELD_SHORTCUT.texts.tokenNotConfigured });
    if (!equalToken(expected, tokenFrom(req))) return res.status(401).json({ success: false, error: FIELD_SHORTCUT.texts.unauthorized });
    try {
      const output = await resolver.resolve(req.body || {});
      return res.json({ success: true, ...output });
    } catch (error) {
      const status = Number(error?.statusCode) || 502;
      logWarn('field.shortcut.resolve.failed', { request_id: req.requestId, status_code: status, error: String(error?.message || error).slice(0, 300) });
      return res.status(status).json({ success: false, error: status === 400 ? error.message : FIELD_SHORTCUT.texts.requestFailed });
    }
  });
  return router;
};

module.exports = { createFieldShortcutResolverRouter, equalToken, tokenFrom };
