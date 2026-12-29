'use strict';

/**
 * live-assistant 独立服务（零第三方依赖，Node 原生 http）。
 *
 * 端点（Nginx 用 api.bamamei.online/live/ 反代到本服务根路径）：
 *   GET  /health                 健康检查 + 快照/档案/事件统计
 *   GET  /hint?token=...         手机优先的私密提示页（token = LIVE_VIEW_TOKEN）
 *   GET  /api/hints?token=...    最近提示 JSON（同 token）
 *   GET  /api/stream?token=...   SSE 实时推送（同 token；EventSource 只能用 query）
 *   POST /api/events             X-Live-Token 评论推送（1.3 采集器）；按 msgId 去重
 *
 * 私密提示：只读本地快照与档案，不查飞书、不发送任何消息到抖音公屏。
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveConfig } = require('./config');
const { createSnapshotLoader } = require('./snapshot');
const { loadKnowledgeBase } = require('./data');
const { EventStore, normalizeEvent } = require('./events');
const { buildHint } = require('./rules');

const SERVICE = 'live-assistant';

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }, extraHeaders));
  res.end(body);
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest();
}

function tokenMatches(provided, expected) {
  if (!expected || !provided) return false;
  try {
    return crypto.timingSafeEqual(sha256(provided), sha256(expected));
  } catch {
    return false;
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const err = new Error('payload too large');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function buildApp(overrides = {}) {
  const config = resolveConfig(overrides);
  fs.mkdirSync(config.dataDir, { recursive: true });
  const snapshotLoader = createSnapshotLoader({
    mirrorDir: config.mirrorDir,
    dataDir: config.dataDir,
    write: overrides.writeSnapshot !== false,
  });
  const snapshot = snapshotLoader.get(); // fail fast if mirror missing/invalid
  const kb = loadKnowledgeBase({
    dataDir: config.dataDir,
    audienceFile: overrides.audienceFile,
    commentsFile: overrides.commentsFile,
    profiles: overrides.profiles,
    comments: overrides.comments,
  });
  const store = new EventStore({
    file: overrides.memoryOnlyEvents ? null : path.join(config.dataDir, 'events.jsonl'),
    maxMemory: config.maxMemoryEvents,
  });
  const sseClients = new Map();
  const hintPagePath = path.join(config.publicDir, 'hint.html');
  let hintPageCache = null;

  function speakerOf(event) {
    if (event.secUid && config.anchorSecUids.has(event.secUid)) return '主播';
    if (!event.secUid && event.nickname && config.anchorNicknames.has(event.nickname)) return '主播';
    return '观众';
  }

  function hintOf(event) {
    const current = snapshotLoader.get();
    const audience = event.secUid ? kb.getAudience(event.secUid) : null;
    const history = event.secUid ? kb.historyFor(event.secUid, 5) : [];
    return buildHint({
      event,
      audience,
      history,
      products: current.items,
      snapshotUpdatedAt: current.snapshotUpdatedAt,
      candidateLimit: config.defaultCandidateLimit,
    });
  }

  function broadcast(eventName, payload) {
    const message = 'event: ' + eventName + '\ndata: ' + JSON.stringify(payload) + '\n\n';
    for (const res of sseClients.keys()) {
      try {
        res.write(message);
      } catch {
        // 连接已断：由 close 事件清理
      }
    }
  }

  function handleOptions(req, res, pathname, corsAllowed, origin) {
    if (pathname === '/api/events' || pathname.startsWith('/api/')) {
      if (origin && !corsAllowed) return sendJson(res, 403, { ok: false, error: 'origin not allowed' });
      res.writeHead(204, corsAllowed ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': 'Content-Type, X-Live-Token',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Max-Age': '600',
      } : {});
      return res.end();
    }
    res.writeHead(204);
    return res.end();
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
    const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
    const origin = req.headers.origin ? String(req.headers.origin) : '';
    const corsAllowed = Boolean(origin && config.allowedOrigins.has(origin));
    if (corsAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') return handleOptions(req, res, pathname, corsAllowed, origin);

    if (pathname === '/health' && req.method === 'GET') {
      const current = snapshotLoader.get();
      return sendJson(res, 200, {
        ok: true,
        service: SERVICE,
        time: new Date().toISOString(),
        snapshot: {
          count: current.items.length,
          updatedAt: current.snapshotUpdatedAt,
          stats: current.stats,
        },
        audience: kb.stats.audienceCount,
        historyComments: kb.stats.viewerCommentCount,
        historySecUidComments: kb.stats.secUidViewerCommentCount,
        events: store.size(),
        sseClients: sseClients.size,
      });
    }

    if ((pathname === '/hint' || pathname === '/hint.html') && req.method === 'GET') {
      if (!config.viewToken) return sendJson(res, 503, { ok: false, error: 'LIVE_VIEW_TOKEN 未配置' });
      const token = url.searchParams.get('token') || '';
      if (!tokenMatches(token, config.viewToken)) return sendJson(res, 401, { ok: false, error: 'unauthorized' });
      if (hintPageCache === null) hintPageCache = fs.readFileSync(hintPagePath, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(hintPageCache);
    }

    if (pathname === '/api/events' && req.method === 'POST') {
      if (origin && !corsAllowed) return sendJson(res, 403, { ok: false, error: 'origin not allowed' });
      if (!config.ingestToken) return sendJson(res, 503, { ok: false, error: 'LIVE_INGEST_TOKEN 未配置' });
      const token = req.headers['x-live-token'];
      if (!tokenMatches(String(token || ''), config.ingestToken)) {
        return sendJson(res, 401, { ok: false, error: 'unauthorized' });
      }
      const rawBody = await readBody(req, config.maxBodyBytes);
      let payload;
      try {
        payload = JSON.parse(rawBody || '{}');
      } catch {
        return sendJson(res, 400, { ok: false, error: 'invalid json' });
      }
      const list = Array.isArray(payload)
        ? payload
        : Array.isArray(payload.events)
          ? payload.events
          : payload.event ? [payload.event] : [payload];
      if (!list.length || list.length > config.maxEventsPerRequest) {
        return sendJson(res, 400, { ok: false, error: 'events must contain 1..' + config.maxEventsPerRequest + ' items' });
      }
      const now = Date.now();
      let accepted = 0;
      let deduped = 0;
      let anchors = 0;
      let ignored = 0;
      for (const raw of list) {
        let event;
        try {
          event = normalizeEvent(raw, { now });
        } catch {
          ignored += 1;
          continue;
        }
        const speaker = speakerOf(event);
        const result = store.append(Object.assign({}, event, { speaker }));
        if (!result.stored) {
          deduped += 1;
          continue;
        }
        accepted += 1;
        if (speaker === '主播') {
          anchors += 1;
          continue;
        }
        try {
          broadcast('hint', hintOf(result.event));
        } catch {
          // 广播失败不影响事件落盘与响应
        }
      }
      return sendJson(res, 200, { ok: true, accepted, deduped, anchors, ignored });
    }

    if ((pathname === '/api/hints' || pathname === '/api/stream') && req.method === 'GET') {
      if (!config.viewToken) return sendJson(res, 503, { ok: false, error: 'LIVE_VIEW_TOKEN 未配置' });
      const provided = url.searchParams.get('token') || req.headers['x-live-view-token'] || '';
      if (!tokenMatches(String(provided), config.viewToken)) {
        return sendJson(res, 401, { ok: false, error: 'unauthorized' });
      }
      if (pathname === '/api/hints') {
        const rawLimit = Number(url.searchParams.get('limit'));
        const limit = Math.min(Math.max(Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 30, 1), 100);
        const viewerEvents = store.recent(limit * 4).filter((event) => event.speaker === '观众');
        const items = viewerEvents.slice(-limit).map((event) => hintOf(event));
        return sendJson(res, 200, { ok: true, count: items.length, items });
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
        'Referrer-Policy': 'no-referrer',
      });
      res.write('retry: 3000\n\n');
      res.write('event: hello\ndata: ' + JSON.stringify({ ok: true, serverTime: new Date().toISOString() }) + '\n\n');
      sseClients.set(res, null);
      const heartbeat = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          // 忽略写失败
        }
      }, 20000);
      sseClients.set(res, heartbeat);
      req.on('close', () => {
        const timer = sseClients.get(res);
        if (timer) clearInterval(timer);
        sseClients.delete(res);
      });
      return undefined;
    }

    return sendJson(res, 404, { ok: false, error: 'not found' });
  }

  const server = http.createServer((req, res) => {
    Promise.resolve(handle(req, res)).catch((err) => {
      const status = err && err.status ? err.status : 500;
      if (!res.headersSent) {
        sendJson(res, status, { ok: false, error: status === 500 ? 'internal error' : String(err.message || err) });
      } else if (!res.writableEnded) {
        try { res.end(); } catch { /* ignore */ }
      }
    });
  });

  return {
    config,
    server,
    snapshot,
    state: { snapshotLoader, kb, store, sseClients },
    hintOf,
    listen() {
      return new Promise((resolve, reject) => {
        const onError = (err) => {
          server.off('error', onError);
          reject(err);
        };
        server.once('error', onError);
        server.listen(config.port, config.host, () => {
          server.off('error', onError);
          resolve(server.address());
        });
      });
    },
    close() {
      for (const [res, timer] of sseClients) {
        if (timer) clearInterval(timer);
        try { res.end(); } catch { /* ignore */ }
      }
      sseClients.clear();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

if (require.main === module) {
  const app = buildApp();
  app.listen().then((address) => {
    const info = typeof address === 'object' && address ? address : {};
    process.stdout.write(JSON.stringify({
      event: 'live-assistant.started',
      service: SERVICE,
      host: info.address,
      port: info.port,
      snapshotCount: app.snapshot.items.length,
      snapshotUpdatedAt: app.snapshot.snapshotUpdatedAt,
    }) + '\n');
  }).catch((err) => {
    process.stderr.write(JSON.stringify({ event: 'live-assistant.start_failed', message: String(err && err.message || err) }) + '\n');
    process.exit(1);
  });
}

module.exports = { buildApp, SERVICE };
