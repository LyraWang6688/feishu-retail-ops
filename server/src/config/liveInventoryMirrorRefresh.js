'use strict';

/**
 * liveInventory 写入后，飞书公式列（库存键 / recordID）可能还没算出来。
 * 2026-12-18：以前在请求内固定等 6 秒（[0,300,800,1600,3200]）、等不齐就抛错；
 * 两次验收因此被误判「入库没成功」（其实飞书已经写成功）。
 * 新口径：写完立即回读一次；仍缺就落 pending，交给后台按本文件的节奏继续试。
 * ⚠️ 这里的退避只是『调度节奏』，不是『多久内必须齐』的成功期限。
 */
const path = require('node:path');

const positiveInt = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

const LIVE_INVENTORY_MIRROR_REFRESH = Object.freeze({
  pendingDir: String(process.env.LIVE_INVENTORY_MIRROR_PENDING_DIR || '').trim()
    || path.join(__dirname, '..', '..', 'data', 'live_inventory_mirror_pending'),
  salesDetailPendingDir: String(process.env.SALES_DETAIL_STOCK_PENDING_DIR || '').trim()
    || path.join(__dirname, '..', '..', 'data', 'sales_detail_stock_pending'),
  pollIntervalMs: positiveInt('LIVE_INVENTORY_MIRROR_POLL_MS', 15 * 1000),
  retryDelaysMs: Object.freeze([
    positiveInt('LIVE_INVENTORY_MIRROR_RETRY_FIRST_MS', 30 * 1000),
    positiveInt('LIVE_INVENTORY_MIRROR_RETRY_SECOND_MS', 60 * 1000),
    positiveInt('LIVE_INVENTORY_MIRROR_RETRY_THIRD_MS', 2 * 60 * 1000),
    positiveInt('LIVE_INVENTORY_MIRROR_RETRY_FOURTH_MS', 5 * 60 * 1000),
    positiveInt('LIVE_INVENTORY_MIRROR_RETRY_MAX_MS', 10 * 60 * 1000),
  ]),
});

const retryDelayMsFor = (failedAttempts) => {
  const list = LIVE_INVENTORY_MIRROR_REFRESH.retryDelaysMs;
  const idx = Math.min(Math.max(Number(failedAttempts) || 0, 0), list.length - 1);
  return list[idx];
};

module.exports = { LIVE_INVENTORY_MIRROR_REFRESH, retryDelayMsFor };
