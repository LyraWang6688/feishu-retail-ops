'use strict';

/**
 * live-assistant 配置（唯一入口）。
 *
 * - 优先读进程环境变量；缺失时才从 live-assistant/.env 补（不覆盖已有 env）。
 * - token / 提示页地址属于秘密，只从环境读，不写进仓库、不打印日志。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

// 主播账号（secUid）；用于把主播自己的回复标记为「主播」，不给主播回复生成选货提示。
const DEFAULT_ANCHOR_SEC_UIDS = Object.freeze([
  'MS4wLjABAAAAe6yisnPzrOD2TOVJD6NyPkat66bbggcDbCqmkRL61ck',
  'MS4wLjABAAAAXRoTd4FU8dv9fo-yrCcQiDAWh5l6m5vYPR-VHg6Lzf4',
]);
const DEFAULT_ANCHOR_NICKNAMES = Object.freeze([
  '广平邯美皮鞋赵姐（每晚八点直播）',
  '广平县邯美皮鞋（夫妻店）',
]);

function parseDotEnv(content) {
  const out = {};
  for (const line of String(content).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value;
  }
  return out;
}

function loadDotEnv(filePath) {
  try {
    const parsed = parseDotEnv(fs.readFileSync(filePath, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

function splitList(value) {
  return String(value || '')
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function resolveConfig(overrides = {}) {
  if (!overrides.skipDotEnv) loadDotEnv(path.join(ROOT, '.env'));
  const env = Object.assign({}, process.env, overrides.env || {});
  const pick = (name, overrideValue) => {
    if (overrideValue !== undefined) return overrideValue;
    return env[name] !== undefined ? env[name] : undefined;
  };
  const host = String(pick('HOST', overrides.host) ?? '127.0.0.1');
  const portRaw = pick('PORT', overrides.port);
  const port = portRaw === undefined || portRaw === '' ? 8789 : Number(portRaw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT 无效: ' + String(portRaw));
  }
  const mirrorDir = path.resolve(String(pick('MIRROR_DIR', overrides.mirrorDir) ?? path.join(ROOT, 'data/mirror')));
  const dataDir = path.resolve(String(pick('DATA_DIR', overrides.dataDir) ?? path.join(ROOT, 'data')));
  const publicDir = path.resolve(String(overrides.publicDir ?? path.join(ROOT, 'public')));
  const ingestToken = String(pick('LIVE_INGEST_TOKEN', overrides.ingestToken) ?? '');
  const viewToken = String(pick('LIVE_VIEW_TOKEN', overrides.viewToken) ?? '');
  const anchorRaw = pick('LIVE_ANCHOR_SEC_UIDS', overrides.anchorSecUids);
  const anchorSecUids = new Set(anchorRaw !== undefined ? splitList(anchorRaw) : DEFAULT_ANCHOR_SEC_UIDS);
  const anchorNicknames = new Set(DEFAULT_ANCHOR_NICKNAMES);
  const allowedOrigins = new Set(
    overrides.allowedOrigins || splitList(env.LIVE_ALLOWED_ORIGINS || 'https://eos.douyin.com')
  );
  return {
    root: ROOT,
    host,
    port,
    mirrorDir,
    dataDir,
    publicDir,
    ingestToken,
    viewToken,
    anchorSecUids,
    anchorNicknames,
    allowedOrigins,
    maxBodyBytes: positiveInt(env.LIVE_MAX_BODY_BYTES, 512 * 1024),
    maxEventsPerRequest: positiveInt(env.LIVE_MAX_EVENTS, 200),
    maxMemoryEvents: positiveInt(env.LIVE_MAX_MEMORY_EVENTS, 500),
    defaultCandidateLimit: positiveInt(env.LIVE_CANDIDATE_LIMIT, 3),
  };
}

module.exports = {
  ROOT,
  DEFAULT_ANCHOR_SEC_UIDS,
  DEFAULT_ANCHOR_NICKNAMES,
  parseDotEnv,
  splitList,
  resolveConfig,
};
