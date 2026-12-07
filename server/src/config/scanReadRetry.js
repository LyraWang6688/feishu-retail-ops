'use strict';

/**
 * 扫码页「读」的瞬时重试节拍（2026-12-07，业务负责人批准）。
 *
 * 为什么单独一份：飞书 1254607「Data not ready」是**瞬时**错误，读一次就放弃太急；
 * 扫码页的读允许**快速重试 2 次**（共 3 次尝试，0.3s / 0.6s 退避）。
 * ⚠️ 只管瞬时错误（判据与网关同源：config/pushRetry 的 isTransientLarkError）；
 *    404 / 字段不存在这类确定性错误**一次都不重试**。
 * ⚠️ 不塞进 config/scanPage.js：那个文件是存量超限件（只许变小）。
 */
const { readInt } = require('./envValue');

const SCAN_READ_RETRY = Object.freeze({
  maxRetries: readInt(process.env, 'SCAN_PAGE_READ_RETRY_TIMES', 2, { min: 0, max: 5 }),
  baseDelayMs: readInt(process.env, 'SCAN_PAGE_READ_RETRY_DELAY_MS', 300, { min: 0, max: 5000 }),
  maxDelayMs: readInt(process.env, 'SCAN_PAGE_READ_RETRY_MAX_DELAY_MS', 2000, { min: 0, max: 10000 }),
});

module.exports = { SCAN_READ_RETRY };
