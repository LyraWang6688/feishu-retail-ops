'use strict';

/**
 * 页面读策略（#1707 P0）：复用扫码页 `scanReadPolicy` 的瞬时判据 + 既有 `withTimeout`，
 * 只给页面读加预算；异步 job 继续用 CRITICAL，不经过这里。
 */
const { withTimeout } = require('../utils/withTimeout');
const { createScanReadPolicy } = require('./scanReadPolicy');
const { resolveOrderReadRetryConfig } = require('../config/orderReadRetry');
const { PAGE_READ } = require('../config/pageRead');
const { logWarn } = require('../utils/logger');

const sleep = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

const createPageReadPolicy = (options = {}) => {
  const singleMs = Number.isFinite(Number(options.singleMs)) ? Math.max(0, Number(options.singleMs)) : PAGE_READ.singleMs;
  const totalMs = Number.isFinite(Number(options.totalMs)) ? Math.max(0, Number(options.totalMs)) : PAGE_READ.totalMs;
  const fastFailMs = Number.isFinite(Number(options.fastFailMs)) ? Math.max(0, Number(options.fastFailMs)) : PAGE_READ.fastFailMs;
  const retry = { ...resolveOrderReadRetryConfig(), ...(options.retry || {}) };
  const wait = options.sleep || sleep;
  const { isTransientReadError } = createScanReadPolicy({ reads: { budgetMs: singleMs } });

  const read = async (label, work) => {
    const startedAt = Date.now();
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await withTimeout(Promise.resolve().then(work), singleMs, label);
      } catch (error) {
        const elapsed = Date.now() - startedAt;
        const canRetry = isTransientReadError(error)
          && attempt < Number(retry.maxRetries || 0)
          && elapsed < fastFailMs;
        if (!canRetry) throw error;
        const delayMs = Math.min(1000, Math.max(0, Number(retry.baseDelayMs || 300)) * (2 ** attempt));
        logWarn('page_read.retry', {
          label, attempt: attempt + 1, of: Number(retry.maxRetries || 0) + 1, delay_ms: delayMs, elapsed_ms: elapsed,
          error: String(error?.message || '').slice(0, 200),
        });
        await wait(delayMs);
      }
    }
  };

  const withTotal = (label, work) => (totalMs > 0
    ? withTimeout(Promise.resolve().then(work), totalMs, label)
    : Promise.resolve().then(work));

  return {
    singleMs, totalMs, fastFailMs, read, withTotal,
    isTransientReadError,
    shouldFallback: (error) => !isTransientReadError(error),
  };
};

let shared = null;
const getPageReadPolicy = () => {
  if (!shared) shared = createPageReadPolicy();
  return shared;
};

module.exports = { createPageReadPolicy, getPageReadPolicy };