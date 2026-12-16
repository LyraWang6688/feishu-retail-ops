'use strict';

/**
 * 自建配品销售的共享口径。
 *
 * ⚠️ 2026-11-24：旧「配品销售 → S交易明细」逐行同步已删除；
 *   direction / status 仍被新链路使用，所以搬到本文件。
 * 2026-12-16：销售分析改读「配品销售」表后，receiptPrefix 已无调用，删除。
 */
const ACCESSORY_SALE = Object.freeze({
  direction: '收入',
  status: '已收款',
});

module.exports = { ACCESSORY_SALE };
