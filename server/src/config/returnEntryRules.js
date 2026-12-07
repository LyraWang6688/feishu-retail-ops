'use strict';

/**
 * 采购退货「勾了哪些尺码、每个几双」的服务端校验 —— **纯函数 · 不碰任何 IO · 配置先行**。
 *
 * ⭐ 2026-12-07（业务负责人）：**退货只走工作台** ⇒ 扫码页那条 `purchase_return` 链退场，
 *   但这套校验规则**不能丢** —— 工作台退货（`multiItemOrderService` → `purchaseReturnService`）
 *   随后会复用它做**服务端同步校验**。
 *
 * 来源：原 `config/scanPurchaseEntryRules.js`（随扫码退货链路删除）。规则**原样搬过来**，
 * 一个判定条件都没改：
 *   · ① 逐条：**尺码**认不出（空 / 非正整数）⇒ `size_unknown`；
 *   · ② 逐条：**数量**认不出 / 超上限 ⇒ `quantity_invalid`；
 *   · ③ 一条明细都没有 ⇒ `return_empty`。
 *
 * 🔴 **本文件不发明任何新规则** —— 逐条抄自原写层（扫码单货品退货）：
 *   历史出处 `services/scanWrite/purchase.js`（已随扫码退货删除，见 git history；
 *   当时行号 `services/scanWriteService.js:1556-1585`）。
 *
 * 🔴 业务口径（业务负责人 2026-10-16）：「**异步只针对"写库"**；**校验必须当场同步拦**」
 *   ⇒ 命中 ⇒ 400 + 同一句人话 + **零写入** + **不调度后台**。
 *   ⚠️ 同一句人话（`TEXTS.sizeUnknownBody` / `quantityInvalidBody{max}` / `returnNoneBody`）
 *      —— 不新造第二句。
 */

// 让 `require('./scanWrite')` 先跑起来（`fillText` / `TEXTS` / 退货链路配置都在那边 —— 只有一份 ✗ 不抄第二份）。
const { fillText, TEXTS, PURCHASE_RETURN } = require('./scanWrite');

/**
 * 校验错误的**来源标记**（历史出处）—— 判据的"同源哨兵"按它断言 ✓。
 * ⚠️ 原扫码写入口已删除；这一串**只作历史锚点**（工作台接线后可改指向自己的写入口）。
 */
const RULES_SOURCE = Object.freeze({
  purchaseReturn: 'services/scanWrite/purchase.js（2026-12-07 前为 services/scanWriteService.js:1556-1585）',
});

/** 错误的**机器码**（与写层**逐字同一套**）—— 路由 / 用例按它分辨是哪一类。 */
const ENTRY_RULE_CODES = Object.freeze({
  sizeUnknown: 'size_unknown',
  quantityInvalid: 'quantity_invalid',
  returnEmpty: 'return_empty',
});

/** 出错的链路（2026-12-07 起只剩「采购退货」；补货那条已退场）。 */
const ENTRY_RULE_CHAINS = Object.freeze({ purchaseReturn: 'purchase_return' });

/**
 * 拦住时那张人话页的**抬头**（H1 一句话 + 照写的人话 + 回上一页 ✓）。
 * ⚠️ 正文**不在这儿**：正文就是**写层那一句**（`TEXTS.sizeUnknownBody` /
 *    `quantityInvalidBody{max}` / `returnNoneBody`）—— **同一句人话**、不是第二句 ✓。
 */
const ENTRY_RULE_TEXTS = Object.freeze({
  entryInvalidTitle: '这一单还没填对',
});

/**
 * ⭐ 正整数（**逐字抄**原写层的 `positiveInteger`）：
 *   `return /^[1-9]\d*$/.test(text) ? Number(text) : null;`
 * ⇒ `0` / `-1` / `1.5` / `abc` / 空串 / `undefined` **一律 `null`**（= 认不出）✓。
 */
const positiveInteger = (raw) => {
  const text = String(raw ?? '').trim();
  return /^[1-9]\d*$/.test(text) ? Number(text) : null;
};

/**
 * 一条明细的**尺寸校验**（逐字同原写层）：
 *   条件：`positiveInteger(entry.size) === null`（尺码**认不出**：空 / 非正整数）
 *   错误码：`size_unknown`
 *   人话：`TEXTS.sizeUnknownBody`（「这个尺码不在「尺码管理」里，请刷新这一页重新选。」）
 */
const entrySizeUnknown = (entry) => {
  if (positiveInteger(entry?.size) !== null) return null;
  return { code: ENTRY_RULE_CODES.sizeUnknown, message: TEXTS.sizeUnknownBody, field: 'size' };
};

/**
 * 一条明细的**数量校验**（逐字同原写层）：
 *   条件：`rawQuantity` 为空 ⇒ 取该链路的 `defaultQuantity`（退货 `PURCHASE_RETURN.defaultQuantity`）；
 *        `quantity === null（0 / 负数 / 小数 / 非数字） || quantity > maxQuantity` ⇒ 拦。
 *   错误码：`quantity_invalid`
 *   人话：`fillText(TEXTS.quantityInvalidBody, { max })`（「数量要填 1 ~ {max} 之间的整数。」）
 * ⚠️ **"空"是合法输入**（不填 = 按默认值 1 双 —— 写层就是这个语义 ✓ 本文件不改它 ✗）。
 */
const entryQuantityInvalid = (entry, chainConfig) => {
  const rawQuantity = String(entry?.quantity ?? '').trim();
  const fallback = chainConfig?.defaultQuantity;
  const quantity = rawQuantity ? positiveInteger(rawQuantity) : fallback;
  const max = Number(chainConfig?.maxQuantity);
  if (quantity !== null && quantity <= max) return null;
  return {
    code: ENTRY_RULE_CODES.quantityInvalid,
    message: fillText(TEXTS.quantityInvalidBody, { max: chainConfig?.maxQuantity }),
    field: 'quantity',
  };
};

/**
 * ⭐⭐ **采购退货的「勾了哪些尺码、每个几双」校验** —— **唯一真源** ✓。
 *
 * 顺序**逐字同原写层**：
 *   ① 逐条：**尺码**认不出 ⇒ `size_unknown`；
 *   ② 逐条：**数量**认不出 / 超上限 ⇒ `quantity_invalid`；
 *   ③ 一条明细都没有（`entries` 为空）⇒ `return_empty`。
 *
 * @param {object} input
 * @param {Array<{size:number|string, quantity:number|string}>} [input.entries] 页面上填的尺码与数量
 * @param {'purchase_return'} input.chain 哪条链路（只认退货；其余原样放行）
 * @returns {null|{code:string, message:string, field:string, rulesTag:string}} `null` = **通过** ✓
 */
const purchaseEntryViolation = ({ entries, chain } = {}) => {
  const isReturn = chain === ENTRY_RULE_CHAINS.purchaseReturn;
  if (!isReturn) return null;
  const chainConfig = PURCHASE_RETURN;
  const list = Array.isArray(entries) ? entries : [];
  const tagged = (violation) => (violation
    ? { ...violation, rulesTag: RULES_SOURCE.purchaseReturn }
    : null);

  // ① / ② 逐条（先尺寸、再数量 —— 与写层同一个顺序 ✓）
  for (const entry of list) {
    const sizeViolation = entrySizeUnknown(entry);
    if (sizeViolation) return tagged(sizeViolation);
    const quantityViolation = entryQuantityInvalid(entry, chainConfig);
    if (quantityViolation) return tagged(quantityViolation);
  }

  // ③ 空单（没有任何明细）
  if (!list.length) {
    return tagged({
      code: ENTRY_RULE_CODES.returnEmpty,
      message: TEXTS.returnNoneBody,
      field: 'entries',
    });
  }

  return null;
};

module.exports = {
  RULES_SOURCE,
  ENTRY_RULE_CODES,
  ENTRY_RULE_CHAINS,
  ENTRY_RULE_TEXTS,
  positiveInteger,
  entrySizeUnknown,
  entryQuantityInvalid,
  purchaseEntryViolation,
};
