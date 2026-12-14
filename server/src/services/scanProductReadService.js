'use strict';

/**
 * 扫码页「按 record_id 取货品」（2026-12-04）。
 * 从 scanPageService 拆出：那里是存量超限件，且这段有独立口径（单条缓存 / 失败降级）。
 */
const { readConfigTable } = require('./mirror/configRead');
const { peekTable: peekConfigRows } = require('./mirror');
const { isDelistedRecord } = require('./productLifecycle');
const { createScanProductRecordCache } = require('./scanProductRecordCache');
const { peekProductSearchSnapshot } = require('./productSearchSnapshot');
const { logWarn } = require('../utils/logger');
const { SCAN_READ_RETRY } = require('../config/scanReadRetry');

const createScanProductReadService = ({
  gateway, config, now = Date.now, readPolicy, productCache: injected = undefined,
} = {}) => {
  if (!gateway) throw new Error('ScanProductReadService requires gateway');
  const cacheConfig = config.productRecordCache || {};
  const productCache = injected === false
    ? null
    : (injected || createScanProductRecordCache({
      ttlMs: cacheConfig.enabled === false ? 0 : cacheConfig.ttlMs,
      maxEntries: cacheConfig.maxEntries,
      now,
      keyPrefix: (() => { try { return gateway?.schema?.appToken || ''; } catch (error) { return ''; } })(),
    }));
  const { withReadBudget, isTransientReadError, isReadConfigError } = readPolicy;
  // ⭐ 2026-12-07（业务负责人）：飞书 1254607 是瞬时错误 ⇒ 这两条读都带上「快速重试 2 次」；
  //   读数写在 config（SCAN_PAGE.reads.retry），不写死在这里。
  const readRetry = SCAN_READ_RETRY;

  /**
   * ⭐ 2026-12-07（线上事故：扫码页「暂时打不开，请稍后再试」）——
   *   **取一条货品优先走「批量读」口**（`batch_get` 只传这 1 条 id）。
   *
   * 依据（同一条货、同一时刻、同一个进程，3 轮交错实测，线上生产 Base）：
   *   · 单条读 `appTableRecord.get`：**6.1 秒 / 14.2 秒 / 6.5 秒**（当天多次落 8 秒预算外 ⇒ 错误页）；
   *   · 批量读 `appTableRecord.batchGet`（1 条）：**1.28 秒 / 1.39 秒 / 1.57 秒**；
   *   · 两者返回的字段数相同（42 列）—— 差别只在**接口通道**，不在字段多少
   *     （顺带实测：`field_names` 裁剪在这张表上不生效，指定只读 1 列也照样回 42 列、耗时也不降 ✗）。
   *
   * 🔴 **「批量没拿到」必须再用单条读确认一次**（不是多余）：
   *   本服务的既有口径是「**否定结果不缓存：新品刚建档就该立刻扫得到**」——
   *   批量口若按索引读，**刚建档的货**可能还没进去；这时直接回 not found 就是把她新上的货报成"没找到" ✗。
   *   ⇒ 命中批量 ⇒ 快；批量为空 ⇒ 退回单条读拿**权威答案**（慢一点，但结论对）。
   * ⚠️ 批量口自己抛错（瞬时错误）⇒ 按既有 catch 口径上抛，不在这里吞（与改前一致）。
   */
  const readOne = async (recordId) => {
    if (typeof gateway.getBatch === 'function') {
      const rows = await gateway.getBatch('product', [recordId], readRetry ? { retry: readRetry } : {});
      const hit = (rows || []).find((row) => row?.record_id === recordId) || null;
      if (hit) return { record: hit, source: 'record_batch' };
    }
    if (typeof gateway.get !== 'function') return { record: null, source: 'record_batch_miss' };
    const record = await gateway.get('product', recordId, readRetry ? { retry: readRetry } : {});
    return { record: record || null, source: 'record_get' };
  };

  const readByRecordId = async ({ recordId, requestId, timing }) => {
    const cached = productCache?.get(recordId);
    if (cached) {
      if (timing) timing.product_source = 'record_cache';
      if (isDelistedRecord(cached)) return { record: null, delisted: true };
      return { record: cached, delisted: false };
    }

    // 全局 product 快照如果已经热，顺手用（只 peek、绝不触发重读）。
    const peeked = peekConfigRows({ gateway, tableKey: 'product', now });
    if (peeked) {
      const found = (peeked || []).find((item) => item?.record_id === recordId) || null;
      if (found) {
        productCache?.set(recordId, found);
        if (timing) timing.product_source = 'config_peek';
        if (isDelistedRecord(found)) return { record: null, delisted: true };
        return { record: found, delisted: false };
      }
    }

    // 启动预热的货品搜索快照（与库存变更解耦）如果还新鲜，直接取这一条；不触发整表读。
    const warmProducts = peekProductSearchSnapshot({ gateway, now });
    if (warmProducts) {
      const found = warmProducts.find((item) => item?.record_id === recordId) || null;
      if (found) {
        productCache?.set(recordId, found);
        if (timing) timing.product_source = 'product_snapshot';
        if (isDelistedRecord(found)) return { record: null, delisted: true };
        return { record: found, delisted: false };
      }
    }

    if (typeof gateway.getBatch === 'function' || typeof gateway.get === 'function') {
      try {
        const picked = await withReadBudget('scan_product_read', () => readOne(recordId));
        const record = picked.record;
        if (record) productCache?.set(recordId, record);
        if (timing) timing.product_source = picked.source;
        if (record && isDelistedRecord(record)) return { record: null, delisted: true };
        return { record: record || null, delisted: false };
      } catch (error) {
        logWarn(config.events.recordLookupFailed, {
          request_id: requestId, product_record_id: recordId, error: error.message,
          retryable: isTransientReadError(error),
        });
        if (isTransientReadError(error)) throw error;
        // 只有配置/凭证没准备才退回整表；记录不存在/权限/字段错误不退回。
        if (!isReadConfigError(error)) return { record: null, delisted: false };
        try {
          const products = await readConfigTable({ gateway, tableKey: 'product' });
          const record = (products || []).find((item) => item?.record_id === recordId) || null;
          if (timing) timing.product_source = 'config_table_fallback';
          if (record && isDelistedRecord(record)) return { record: null, delisted: true };
          return { record, delisted: false };
        } catch (fallbackError) {
          if (isTransientReadError(fallbackError)) throw fallbackError;
          return { record: null, delisted: false };
        }
      }
    }

    // 兼容没有单条读能力的老/假网关：仍走整表快照（行为与改动前一致）。
    const products = await readConfigTable({ gateway, tableKey: 'product' });
    const record = (products || []).find((item) => item?.record_id === recordId) || null;
    if (timing) timing.product_source = 'config_table';
    if (record && isDelistedRecord(record)) return { record: null, delisted: true };
    return { record, delisted: false };
  };

  return { readByRecordId, productCache };
};

module.exports = { createScanProductReadService };