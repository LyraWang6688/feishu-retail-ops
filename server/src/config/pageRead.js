'use strict';

/** 页面读预算（2026-12-04 #1707 P0）：单次 12s / 整页 15s；配置先行。
 *
 * ⭐ 2026-12-07（业务负责人）：「把那个限制去掉，就等他们呗，不是有重试机制吗？」
 *   ⇒ **0 = 不设上限**（`withTimeout` 对 <=0 不包装）：飞书慢的时候宁可等，也别给一张错误页；
 *   nginx 的 `proxy_read_timeout` 是 180s，再长的等待会先在网关断开，不会无限挂。
 */
const { readInt } = require('./envValue');

const PAGE_READ = Object.freeze({
  singleMs: readInt(process.env, 'PAGE_READ_SINGLE_MS', 12000, { min: 0, max: 30000 }),
  totalMs: readInt(process.env, 'PAGE_READ_TOTAL_MS', 15000, { min: 0, max: 60000 }),
  fastFailMs: readInt(process.env, 'PAGE_READ_FAST_FAIL_MS', 3000, { min: 100, max: 10000 }),
});

module.exports = { PAGE_READ };