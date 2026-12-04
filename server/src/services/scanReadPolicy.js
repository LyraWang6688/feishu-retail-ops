'use strict';

/** 扫码页读策略：单次预算 + 瞬时/配置错误判据（2026-12-04）。 */
const { withTimeout } = require('../utils/withTimeout');
const { isTransientLarkError, larkCodeOf } = require('../config/pushRetry');

const createScanReadPolicy = ({ reads = {} } = {}) => {
  const budgetMs = Number.isFinite(Number(reads.budgetMs)) ? Math.max(0, Number(reads.budgetMs)) : 0;
  const isTransientReadError = (error) => {
    if (!error) return false;
    if (error.name === 'TimeoutError' || error.code === 'ETIMEDOUT') return true;
    const code = String(larkCodeOf(error) || '').trim();
    if (code === '1254290') return true;
    return isTransientLarkError(error);
  };
  const isReadConfigError = (error) => /FEISHU_V1_BITABLE_APP_TOKEN|App token|app_id|app_secret|未配置/i
    .test(String(error?.message || ''));
  const withReadBudget = (label, work) => (budgetMs > 0 ? withTimeout(work(), budgetMs, label) : work());
  return { budgetMs, isTransientReadError, isReadConfigError, withReadBudget };
};

module.exports = { createScanReadPolicy };