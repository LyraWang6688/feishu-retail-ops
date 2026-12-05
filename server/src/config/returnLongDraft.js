'use strict';

/**
 * 退货的**长期草稿**（跨天凑单）：
 *   · 当前页退货草稿（数量 / 金额 / 原因）
 *   · 一单多货的待提交清单
 *
 * 为什么单独存：扫码会话默认 12 小时（销售 / 补货 / 退货共用），
 * 退货要跨多天凑 20 双，不能跟 12 小时会话同生命周期。
 *
 * 唯一真源：`SCAN_RETURN_DRAFT_DIR` / `SCAN_RETURN_DRAFT_TTL_MS`；
 * 每次保存顺延续期，提交成功后清掉。
 */
const path = require('path');
const { readInt, readString } = require('./envValue');

const RETURN_LONG_DRAFT = Object.freeze({
  dir: readString(process.env, 'SCAN_RETURN_DRAFT_DIR', path.join(__dirname, '../../data/return_drafts')),
  ttlMs: readInt(process.env, 'SCAN_RETURN_DRAFT_TTL_MS', 30 * 24 * 60 * 60 * 1000, {
    min: 60 * 60 * 1000,
    max: 365 * 24 * 60 * 60 * 1000,
  }),
  idField: 'open_id',
});

module.exports = { RETURN_LONG_DRAFT };
