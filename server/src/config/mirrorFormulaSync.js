'use strict';

/**
 * 货品信息变更后，镜像回读公式列的等待/重试配置（配置先行）。
 *
 * 飞书的公式列（货品信息.编号、实时库存.库存键）在普通字段编辑事件之后可能有短暂延迟；
 * 镜像事件回读如果正好落在公式还没重算完时，就会把旧公式值写进镜像并一直留着。
 * 这里控制「检查公式是否跟上，没跟上就隔一会儿再回读」的次数与间隔。
 */
const { readInt } = require('./envValue');

const MIRROR_FORMULA_SYNC = Object.freeze({
  maxAttempts: readInt(process.env, 'MIRROR_FORMULA_SYNC_MAX_ATTEMPTS', 6, { min: 1, max: 20 }),
  delayMs: readInt(process.env, 'MIRROR_FORMULA_SYNC_DELAY_MS', 800, { min: 0, max: 10000 }),
});

module.exports = { MIRROR_FORMULA_SYNC };
