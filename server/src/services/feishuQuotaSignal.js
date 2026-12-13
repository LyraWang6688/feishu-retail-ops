'use strict';

/**
 * 额度用尽信号（2026-12-13）：把飞书返回的 429 / 99991403 统一喂给应用路由器，触发自动切换。
 *
 * 为什么需要它：assertSuccess 只能看到「业务响应 code」；HTTP 429 是 SDK 抛出的异常，
 *   不会走到 assertSuccess。所以还要在 SDK 的 error logger（所有请求的必经点）里识别。
 */
const QUOTA_CODES = new Set(['99991403', 99991403]);
const QUOTA_TEXT = /quota|额度/i;

const isQuotaError = (value, depth = 0) => {
  if (!value || depth > 3) return false;
  if (Array.isArray(value)) return value.some((item) => isQuotaError(item, depth + 1));
  if (typeof value === 'string') return QUOTA_TEXT.test(value);
  if (typeof value !== 'object') return false;
  const code = value.code ?? value.status;
  if (QUOTA_CODES.has(code) || code === 429) return true;
  if (value.response?.status === 429) return true;
  if (value.response?.data && isQuotaError(value.response.data, depth + 1)) return true;
  if (value.config?.data && false) return false;
  return QUOTA_TEXT.test(String(value.msg || value.message || ''));
};

const noteQuotaError = (value) => {
  if (!isQuotaError(value)) return false;
  try {
    // 延迟 require：larkLogger → quotaSignal → appRouter → larkLogger 会成环。
    // eslint-disable-next-line global-require
    const { getSharedAppRouter } = require('./feishuAppRouter');
    return getSharedAppRouter().noteQuotaExceeded();
  } catch (_) {
    return false;
  }
};

module.exports = { isQuotaError, noteQuotaError };