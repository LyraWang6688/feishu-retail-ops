'use strict';

/** 页面读预算（2026-12-04 #1707 P0）：单次 8s / 整页 12s；配置先行。 */
const { readInt } = require('./envValue');

const PAGE_READ = Object.freeze({
  singleMs: readInt(process.env, 'PAGE_READ_SINGLE_MS', 12000, { min: 1000, max: 30000 }),
  totalMs: readInt(process.env, 'PAGE_READ_TOTAL_MS', 15000, { min: 1000, max: 60000 }),
  fastFailMs: readInt(process.env, 'PAGE_READ_FAST_FAIL_MS', 3000, { min: 100, max: 10000 }),
});

module.exports = { PAGE_READ };