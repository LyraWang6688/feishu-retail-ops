const { textValue } = require('./v1BitableGateway');
const { equalsFormula } = require('./bitableFilterFormula');
const { IDEMPOTENCY_KEY_FIELD, createOnceByKey } = require('../infrastructure/idempotencyKey');
const { relation } = require('./v1ReferenceResolver');
const { personPatch } = require('./personFieldService');
const { batchQuantityFields } = require('../config/purchaseBatchQuantity');
// 2026-12-07 采购类型（鞋类/配品）：退货批次也是鞋类。
const { PURCHASE_KINDS } = require('../config/purchaseKinds');
const { logInfo, logWarn } = require('../utils/logger');

/**
 * 数字列的唯一判据（`undefined` / `null` / 空串 ⇒ `null` = **这一列不写**；
 * 认不出数字 ⇒ `null`）。
 *
 * ⚠️ **绝不往数字列写空值**（"往表里塞东西"，而且让"谁写的"变得看不出来）；
 *   原来的写法是 `writeAcceptance` 里的一个局部 lambda（2026-10-15 上移到模块级，
 *   因为退货整单金额那条路也要用**同一个**判据 ⇒ 不抄第二份 ✗）。
 */
const numericOrNull = (value) => (value === undefined || value === null || value === ''
  ? null
  : (Number.isFinite(Number(value)) ? Number(value) : null));

// 「报货批次」**那一行**的读写（业务负责人 2026-10-07 把它定为"控制到货情况"的表）。
//
// 它只管这几件事，一件都不多：
//   · 按「报货批次号」把那一行**找出来**；
//   · **退货**批次也建那一行（2026-10-07 晚口径变更：只写 批次号 + 幂等键，
//     **不写「到货状态」** ⇒ 不进 9 点推送的「未到货」候选）；
//   · 到货状态（报货新建 = 未到货 / 到货确认成功 = 已到货）；
//   · 「单据」附件（出图之后把采购申请单 / 采购退货单的 PNG 回填到这里）；
//   · ⭐ **到货核对的落点**（2026-10-07 晚 → 2026-10-09 收窄）：
//     原先写「到货文字说明（该列已从真表退场）」＋「确认状态」两列；**2026-10-09 只读核对生产真表：
//     这两列也没有了**（报货批次真表 12 列里找不到）⇒ 按"映射 ＋ 写入点一起删"：
//       · `writeAcceptance` **只再写**「实际数量」「发生金额」（结构化验收照写）；
//       · `markConfirmed`（写确认状态）**整个删除**；
//       · `createForReturnBatch`（采购退货批次建行）随采购退货入口一起删除
//         —— ⭐ **2026-10-11 已恢复**：退货入口改走扫码页（业务负责人当天定），
//           批次行仍按老口径建（**只写 批次号 + 幂等键、不写「到货状态」**）；
//       · `config/purchaseAcceptance.js` 与它的单选取值契约一并退场。
//
// 🔄 「采购行为」这一列的**口径 2026-10-12 反转**（业务负责人新原话（逐字）：
//    「**采购主表里面的采购行为确实是需要的，因为一个是报货，一个是退货**」）：
//    · **建行时写**（值 = 行为记录 id；报货走 `purchaseWebhookService` 那条，
//      退货走本文件的 `createForReturnBatch(batchNo, { behaviorRecordId })`）；
//    · **「采购明细.采购行为」是它的 Lookup（只读）** ⇒ 明细侧**一律不写**（2026-10-12 热修已撤两处写入）。
//    （旧口径「不用管」写在 2026-10-07，已作废 —— 她今天明确要它。）
//
// ⚠️ 「到货日」「验收人」**不在这个 service 的读写范围里**：它们在真表上是飞书
//    **自动字段**（更新时间 / 创建人），代码一律不写（写了会被自动覆盖或直接报错）。
//
// ⚠️ 为什么单独一个 service（AGENTS.md《底层工程原则》的「模块化」）：
//    `PurchaseWebhookService` 已经背了"报货 → 出单 → 出图 → 发群"整条链路；
//    批次行怎么维护是另一件事，将来还会被 9 点推送 / 到货核对复用。
//
// 到货判断只看「发生行为」：报货 = PURCHASE_ORDER，验收成功 = PURCHASE_IN。

// ⛔ `purchaseBatchRowKey` 曾在 2026-10-09 随 `createForReturnBatch` 一起删除；
//    **2026-10-11 随退货入口（改走扫码页）一起恢复** —— 报货那条链路的批次键仍在
//    `ensurePostingPlan` 里（`purchase_batch:<task_id>`），不走这个函数。
/** 按批次号算「报货批次」行的幂等键（同一批只建一行）。 */
const purchaseBatchRowKey = (batchNo) => `purchase_batch:${String(batchNo || '').trim()}`;

/** 附件单元格 → file_token 列表（飞书 GET 回来是 `[{ file_token, name }]`）。 */
const attachmentTokens = (value) => (Array.isArray(value) ? value : [])
  .map((item) => item?.file_token || item?.fileToken || item?.token || '')
  .filter(Boolean);

/** 附件单元格 → 文件名列表（用来判"这一张图是不是已经写过了"）。 */
const attachmentNames = (value) => (Array.isArray(value) ? value : [])
  .map((item) => String(item?.name || ''))
  .filter(Boolean);

/** 2026-12-14：验收后实时库存变了 ⇒ 销售明细的「库存数量」公式列要重新读回镜像（否则交付页显示库存不足）。 */
const refreshSalesDetailStockMirror = async (gateway) => {
  if (process.env.NODE_ENV !== 'production') return;
  try {
    // eslint-disable-next-line global-require
    const { V1BitableGateway } = require('./v1BitableGateway');
    // eslint-disable-next-line global-require
    const { getMirror } = require('./mirror');
    const fresh = new V1BitableGateway({ mirrorBypass: true });
    const rows = await fresh.listAll('salesDetail');
    const mirror = getMirror();
    if (mirror) { mirror.upsertMany('salesDetail', rows || []); mirror.flush(); }
  } catch (error) {
    logWarn('purchase.arrival.sales_stock_refresh_failed', { error: error.message });
  }
};

class PurchaseOrderBatchService {
  constructor({ gateway } = {}) {
    if (!gateway) throw new Error('PurchaseOrderBatchService 需要 gateway');
    this.gateway = gateway;
  }

  /**
   * 按「报货批次号」找那一行。
   *
   * ⭐ 2026-12-03（业务负责人 · 删除提速）：原来**整表读**（生产实测 8~10 秒/次，
   *   删除一次要 15~19 秒，她会连点好几次）⇒ 改成按「报货批次号」**过滤查询**。
   *   · 报货批次号是**文本列**（不是关联列）—— 关联列拼 filter 会被飞书忽略/报 1254018，
   *     文本列没有这个问题（见 `bitableFilterFormula.js` 文件头的实测记录）；
   *   · 过滤结果仍然**逐条精确比对**（`=== wanted`），不把"包含"当成命中；
   *   · 过滤查询**出错**（网络/权限/公式）⇒ **回退整表读**：宁可慢一次，也不改变语义；
   *   · 过滤**返回空** ⇒ 直接 null（不再回退整表读）—— 那正是提速要走的那条路。
   * 找不到就返回 null（调用方各自决定是 warn 还是抛）。
   */
  async findByBatchNo(batchNo) {
    const wanted = String(batchNo || '').trim();
    if (!wanted) return null;
    const table = this.gateway.table('purchaseOrderBatch');
    const field = table?.fields?.batchNo;
    if (!field) return null;
    const formula = equalsFormula(field, wanted);
    if (formula && typeof this.gateway.listByFilter === 'function') {
      try {
        const records = await this.gateway.listByFilter('purchaseOrderBatch', formula);
        return (records || []).find(
          (record) => textValue(record?.fields?.[field]).trim() === wanted,
        ) || null;
      } catch (error) {
        logWarn('purchase.batch.find_by_filter_failed', {
          batch_no: wanted, error: String(error?.message || error).slice(0, 300),
          hint: '过滤查询失败 ⇒ 回退整表读（语义不变，只是慢）',
        });
      }
    }
    const records = await this.gateway.listAll('purchaseOrderBatch');
    return (records || []).find(
      (record) => textValue(record?.fields?.[field]).trim() === wanted,
    ) || null;
  }

  /**
   * ⭐ 2026-10-11：**采购退货批次**也在「报货批次」建一行（只写 批次号 + 幂等键）。
   *
   * 为什么必须建：退货单的 PNG 要有落点（「报货批次.单据」），否则附件回填那一步只会记一条
   * `purchase.batch.document.no_record` 的 warn（图的落点没了）。
   * 🔴 **刻意不写「到货状态」**（业务负责人 2026-10-07 的退货口径）：留空 ⇒ 每天 9 点那条
   *    「未到货」推送与工作台待验收列表**都看不见退货批次**。
   *    ⚠️ 不许"顺手写个空串"：往单选里写空串同样是往表里塞东西。
   *
   * 幂等（两步，缺一不可）：
   *   ① **先按批次号回查**（`findByBatchNo`）：命中就**原样复用**那一行，且**绝不改它的
   *      「到货状态」**（万一同一个批次号上先建过报货那半边，那个「未到货」必须原样保留）；
   *   ② 没有才 `createOnceByKey`，键 = `purchase_batch:<批次号>`。
   *
   * ⚠️ 2026-10-09 这个方法曾随「信息填写」入口退场一起删除；2026-10-11 退货入口改走扫码页
   *    ⇒ **按原实现恢复**（只写两列 + 两步幂等），报货那条链路的批次键仍在
   *    `ensurePostingPlan`（`purchase_batch:<task_id>`），两者互不影响。
   */
  async createForReturnBatch(batchNo, { correlation = {}, behaviorRecordId = '', quantity = 0, returnReason = '', operatorOpenId = '' } = {}) {
    const wanted = String(batchNo || '').trim();
    if (!wanted) {
      // 没有号就**不编**：调用方自己决定怎么提示。
      return { created: false, reason: 'no_batch_no', batch_no: '' };
    }
    const key = purchaseBatchRowKey(wanted);
    const existing = await this.findByBatchNo(wanted);
    if (existing) {
      logInfo('purchase.return.batch.record_ensured', {
        batch_no: wanted,
        batch_record_id: existing.record_id,
        reused: true,
        matched_by: 'batch_no',
      });
      return {
        created: false, reused: true, recordId: existing.record_id, batch_no: wanted, idempotency_key: key,
      };
    }
    const batch = await createOnceByKey({
      gateway: this.gateway,
      tableKey: 'purchaseOrderBatch',
      keyField: IDEMPOTENCY_KEY_FIELD,
      keyValue: key,
      label: `退货批次 ${wanted}`,
      correlation,
      // ⚠️ **没有** arrivalStatus（见上面的 🔴：退货批次行不写「到货状态」）。
      // ⭐⭐ 2026-10-12（业务负责人）：「采购主表里面的采购行为确实是需要的，一个是报货、一个是退货」
      //    ⇒ 建主表行时写「**采购行为**」（**退货这一路 = 采购退货那一档**）。
      //    值 = 调用方从 `draft.behavior_record_id` 传进来的**行为记录 id**；
      //    空值 ⇒ `relation` 返 `undefined` ⇒ 网关跳过，不会写空。
      //    ⚠️ 「采购明细.采购行为」是这一列的 **Lookup（只读）** ⇒ 明细侧不许写（已撤）。
      values: {
        batchNo: wanted,
        idempotencyKey: key,
        // 2026-12-07：采购主表「采购类型」—— 退货批次同属鞋类（配品走自己那条路写「配品」）。
        purchaseType: PURCHASE_KINDS.shoe.label,
        behavior: relation(behaviorRecordId),
        // 2026-12-05：「供应商」是 Lookup / 公式只读列，代码**不写**。
        // 退货批次不写采购明细 ⇒ 该列由批次号前段（供应商名）用公式提取。
        // 2026-12-05：退货原因（每个货品原文的集合）；空 ⇒ 不写。
        ...(String(returnReason || '').trim() ? { returnReason: String(returnReason) } : {}),
        // 2026-12-06：退货批次也写录单人（供应主表原「报货人」已改名「录单人」）。
        ...personPatch({ tableKey: 'purchaseOrderBatch', fieldKey: 'reportedBy', operatorOpenId }),
        // ⭐⭐ 2026-10-12（她测出来的缺口）：「录入数量」= 这一批的**录入数量合计**。
        //    ⚠️ 拿不到 / 0 ⇒ `batchQuantityFields` 返空对象 ⇒ **这一列不写**（不写空、也不写 0）。
        ...batchQuantityFields([{ quantity }]),
      },
    });
    logInfo('purchase.return.batch.record_ensured', {
      batch_no: wanted,
      batch_record_id: batch.recordId,
      reused: batch.reused === true,
      idempotency_key: key,
    });
    return {
      created: true, reused: batch.reused === true, recordId: batch.recordId, batch_no: wanted, idempotency_key: key,
    };
  }

  /**
   * ⭐⭐ 2026-12-07（业务负责人）：退货也要在「供应主表」留痕 ——
   *   「退货日它就是出库日，你要把那个日期写上；你要把退货的库存流水也关联上」。
   *   · 「出入库日」（原名「到货日」）= 这一次退货发生的时刻（毫秒时间戳，飞书日期字段只收这个）
   *   · 「库存流水」（原名「入库流水」，双向关联到「库存流水」表）= 这一次退货产生的流水行
   * ⚠️ 调用方必须把它当**增强**：库存已经扣了，这一步失败**不能**把整单判失败（只记 warn）。
   */
  async writeReturnMovement({ batchRecordId = '', occurredAtMs = 0, ledgerRecordIds = [], correlation = {} } = {}) {
    const recordId = String(batchRecordId || '').trim();
    const ms = Number(occurredAtMs);
    const ids = (Array.isArray(ledgerRecordIds) ? ledgerRecordIds : [])
      .map((id) => String(id || '').trim()).filter(Boolean);
    if (!recordId) return { updated: false, reason: 'no_batch_record_id' };
    // 幂等：同一张退货单重放时不再改写（出入库日/库存流水 已经写过就保持第一次的值）。
    try {
      const fields = this.gateway.table('purchaseOrderBatch').fields || {};
      const current = await this.gateway.get('purchaseOrderBatch', recordId);
      const alreadyDate = current && current.fields && current.fields[fields.arrivalDate];
      if (alreadyDate) return { updated: false, reason: 'already_written', batch_record_id: recordId };
    } catch (error) { /* 读不到就照写：宁可多写一次，也不能漏记 */ }
    const values = {};
    if (Number.isFinite(ms) && ms > 0) values.arrivalDate = ms;
    if (ids.length) values.inventoryLedger = relation(ids);
    if (!Object.keys(values).length) return { updated: false, reason: 'nothing_to_write' };
    await this.gateway.update('purchaseOrderBatch', recordId, values, { correlation });
    logInfo('purchase.return.batch.movement_written', {
      batch_record_id: recordId, ledger_count: ids.length, occurred_at_ms: Number.isFinite(ms) ? ms : 0,
    });
    return { updated: true, batch_record_id: recordId, ledger_count: ids.length };
  }
  /**
   * 验收成功之后：发生行为改成「入库」，并写用户点击验收的时间到「出入库日」。
   * 不再写「到货状态」。
   *
   * ⚠️ 调用方必须把它当**增强**：入库事实已经落地，这一步失败**不能**把整单判失败。
   */
  async markArrived(batchNo, { behaviorRecordId = '', arrivalDate = '', correlation = {}, extraValues = {} } = {}) {
    const record = await this.findByBatchNo(batchNo);
    if (!record) {
      logWarn('purchase.batch.arrived.no_record', { batch_no: batchNo });
      return { updated: false, reason: 'no_batch_record', batch_no: batchNo };
    }
    // 2026-12-10：允许同一笔写入里带上调用方自己的字段（配品验收：实际金额 / 验收人），
    //   这样「行为=入库」与金额一次写完，不会出现「金额写了、行为没写」的半截状态。
    const values = { ...(extraValues || {}) };
    const behaviorId = String(behaviorRecordId || '').trim();
    if (behaviorId) values.behavior = relation(behaviorId);
    const arrivedAt = String(arrivalDate || '').trim();
    const arrivedAtMs = arrivedAt ? Date.parse(arrivedAt) : null;
    if (arrivedAt && !Number.isFinite(arrivedAtMs)) {
      logWarn('purchase.batch.arrived.invalid_date', { batch_no: batchNo, arrival_date: arrivedAt });
      return { updated: false, reason: 'invalid_arrival_date', batch_no: batchNo };
    }
    // 飞书日期时间字段收毫秒时间戳，不收 ISO 字符串（生产实测 1254064 DatetimeFieldConvFail）。
    if (arrivedAtMs) values.arrivalDate = arrivedAtMs;
    if (!Object.keys(values).length) return { updated: false, reason: 'nothing_to_write', batch_no: batchNo };
    await this.gateway.update('purchaseOrderBatch', record.record_id, values, { correlation });
    logInfo('purchase.batch.arrived.written', {
      batch_no: batchNo, record_id: record.record_id, behavior_record_id: behaviorId,
      arrival_date: arrivedAt, arrival_date_ms: arrivedAtMs,
    });
    await refreshSalesDetailStockMirror(this.gateway);
    return {
      updated: true, record_id: record.record_id, batch_no: batchNo,
      behavior_record_id: behaviorId, arrival_date: arrivedAt, arrival_date_ms: arrivedAtMs,
    };
  }

  // ── 到货核对的落点（2026-10-07 晚：从已删除的「到货验收」表搬到这里）───────────
  // ⛔ 2026-10-09：`confirmedStatus`（确认状态取值）与 `markConfirmed`（写确认状态）
  //    **已删除**：那一列在真表上没有了（生产 12 列里没有「确认状态」）。

  /**
   * 定位这一批在「报货批次」里的**那一行**。
   *
   * 优先用**批次 record id**（调用方从采购申请行的「报货批次号」关联上读到的，最准、零额外请求）；
   * 拿不到才按**批次号**整表回查（`findByBatchNo`）。
   *
   * @returns {Promise<{record_id: string, matched_by: 'record_id'|'batch_no'}|null>}
   */
  static supplierNamesOfLookup(cell) {
    const texts = [];
    const walk = (value) => {
      if (value == null) return;
      if (Array.isArray(value)) { value.forEach(walk); return; }
      if (typeof value === 'string' || typeof value === 'number') { texts.push(String(value)); return; }
      if (typeof value === 'object') {
        if (value.text != null) walk(value.text);
        else if (value.name != null) walk(value.name);
      }
    };
    walk(cell);
    return [...new Set(texts
      .flatMap((text) => String(text).split(/[,，、]/))
      .map((text) => text.trim())
      .filter(Boolean))];
  }

  async locate({ batchNo = '', batchRecordId = '' } = {}) {
    const wantedId = String(batchRecordId || '').trim();
    if (wantedId) return { record_id: wantedId, matched_by: 'record_id' };
    const record = await this.findByBatchNo(batchNo);
    return record ? { record_id: record.record_id, matched_by: 'batch_no' } : null;
  }

  /**
   * ⭐⭐ 2026-10-15（业务负责人裁决）：**退货这一批的「整单金额」**
   *   写到这一行的「**发生金额**」（`actualAmount`）。
   *
   * 依据（**都在文件里**）：
   *   · 她 2026-10-14 晚逐字：「**退货整单金额（必填），与补货同一套配置**」
   *     （落地在 `config/scanWrite.js` 的 `PURCHASE_AMOUNT` + PR #561）；
   *   · 她 **2026-10-15 裁决ⓐ**：列名 = **复用「发生金额」**
   *     （`config/v1BitableSchema.js` 的 `purchaseOrderBatch.fields.actualAmount`，**不用改 schema**）。
   *
   * 🔴 **只有退货走这里——补货（报货）那条不写这一列**：
   *   我在 2026-10-15 只读核出的事实（不凭印象 ✗）：
   *   · 补货那条：`services/purchaseWebhookService.js` 的 `confirmPurchaseRequest`
   *     建行时只写批次号 / 幂等键 / 发生行为（不再写 `arrivalStatus`；注释逐字：
   *     「她走的两条入口（供应商报单 webhook / 扫码页补货）都汇到这一处建行点」）
   *     ⇒ 这条批次**会**进到货验收清单（`services/purchasePendingBatchService.js`
   *     按 `到货状态 = 未到货` 过滤）⇒ 她之后**到货核对**填的「发生金额」
   *     会经本文件的 `writeAcceptance`（下面那个方法）**写同一行的同一列**，
   *     而且**没有「已有值不覆盖」的保护** ⇒ 两边都写 = **同一个单元格两个写入者** ✗；
   *   · 退货那条：`createForReturnBatch`（上面）建行时**不写「到货状态」** ⇒
   *     不进到货清单、不会被到货核对写到 ⇒ **独占这一列** ✓。
   *   ⇒ 补货那半**待她裁**（Lead 已在问：「报货时填的那个金额，和到货时填的
   *     「发生金额」是同一个数吗？」）；本方法**只给退货用** ✗。
   *
   * ⚠️ 语义提醒：「发生金额」在她 2026-10-08 的口径里是「**这一次供应商的金额**」
   *   （见 `writeAcceptance` 的方法头）；退货这一批**没有「到货」那一步** ⇒
   *   这里写的就是她**提交退货时填的那个整单金额** ✓（不是"到货金额"）。
   *
   * 🔴 **只写这一列** ✗：不动「实际数量」、不动「到货状态」（后者是到货核对那条链路的事）。
   * ⚠️ 幂等：写的是**同一个值**（整批一个数）⇒ 重复执行结果一致（**不新建行、不累加**）✓。
   *
   * @returns {Promise<{updated: boolean, reason?: string, record_id?: string, actual_amount?: number}>}
   *   找不到行 / 值不是数字 ⇒ `updated:false` + `reason`（**不抛**）——
   *   调用方（`purchaseReturnService`）据此**如实报失败**（**不许假成功** ✗）。
   */
  async writeOrderAmount({ batchNo = '', batchRecordId = '', actualAmount, correlation = {} } = {}) {
    // 没有批次身份（两个都空）= "孤儿调用"（与 `writeAcceptance` 同一条口径）。
    if (!String(batchNo || '').trim() && !String(batchRecordId || '').trim()) {
      return { updated: false, reason: 'no_batch_identity', batch_no: '' };
    }
    const target = await this.locate({ batchNo, batchRecordId });
    if (!target) {
      logWarn('purchase.batch.order_amount.no_record', { batch_no: batchNo, batch_record_id: batchRecordId });
      return { updated: false, reason: 'no_batch_record', batch_no: batchNo };
    }
    const amount = numericOrNull(actualAmount);
    if (amount === null) {
      // ↙️ 这里**不是"没填就不写"**：调用方只在**非空**时才会进来（页面那道闸门已经拦了空与非数字）
      //   ⇒ 走到这里说明值认不出 ⇒ **如实报失败**（不能当"没填"滑过去 ✗）。
      logWarn('purchase.batch.order_amount.not_a_number', {
        batch_no: batchNo, batch_record_id: target.record_id,
      });
      return { updated: false, reason: 'not_a_number', record_id: target.record_id, batch_no: batchNo };
    }
    // ⚠️ **写失败一律不抛**：返回 `updated:false` + `reason`，由调用方（退货那条路）**如实报失败** ——
    //    "落表失败 ⇒ 如实报写入失败、**不许假成功**"是业务负责人的硬要求 ✗；
    //    原始错误只进日志（不进她看得见的页面）。
    try {
      await this.gateway.update('purchaseOrderBatch', target.record_id, { actualAmount: amount }, { correlation });
    } catch (error) {
      logWarn('purchase.batch.order_amount.update_failed', {
        batch_no: batchNo, batch_record_id: target.record_id, error: error?.message,
      });
      return { updated: false, reason: 'update_failed', record_id: target.record_id, batch_no: batchNo };
    }
    logInfo('purchase.batch.order_amount.written', {
      batch_no: batchNo,
      batch_record_id: target.record_id,
      matched_by: target.matched_by,
      actual_amount: amount,
      source: 'scan_return_submit',
      // 明写"没动别的列"：这是口径，也是将来别人改这段代码时的绊线。
      wrote_actual_quantity: false,

    });
    return {
      updated: true, record_id: target.record_id, matched_by: target.matched_by,
      batch_no: batchNo, actual_amount: amount,
    };
  }

  /**
   * ⭐ 把**结构化验收结果**写到这一批的批次行上（**到货确认的第一步**，在入库之前）。
   *
   * ⭐⭐ 2026-10-08（业务负责人亲自批准）：「**实际数量**」「**发生金额**」两个值
   *   在**同一次 update** 里一起写（她的口径：「录入数量：我们报单时候的数量；
   *   实际数量：我们到货的数量；发生金额：这一次供应商的金额」）：
   *     · `actualQuantity` = **代码算出来的**实际到货数合计（`actual = 0` 的行加 0
   *       ⇒ 与库存口径一致）；
   *     · `actualAmount`   = 她在卡片表单里填的**整批金额**（提交时已校验：非空、数字、非负）。
   *   ⚠️ 本方法**只照传进来的值写，不重算**（算/校验是到货核对那一步的职责）。
   *   ⚠️ 值为 `undefined` / `null` / 非数字时**那一列不写**（绝不写空值进去：
   *      往数字列写空串是"往表里塞东西"，而且会让"谁写的"变得看不出来）。
   *   ⚠️ 幂等：写的是**同一个值**（整批一个数），重复执行结果一致（不新建行、不累加）。
   *
   * ⛔ **2026-10-09**：原先这里还写「到货文字说明（该列已从真表退场）」(`acceptanceText`)；那一列在真表上
   *   **没有了**（生产 12 列里找不到）⇒ 写入点删除，本方法只再写上面两列。
   *   ⚠️ 调用方仍然把她的原话留在本地草稿（`draft.acceptance_text`）里 —— 那是
   *      **解析实际到货情况的输入**，与"要不要往表里落一列"是两件事。
   *
   * 为什么要单独一步、而且在入库之前：
   *   · 她的口径是"到货信息的落点搬到报货批次"——这两个数是这次核对**唯一的人工输入**，
   *     先落上，后续入库失败重试时也不用她再说一遍。
   *
   * @returns {Promise<{updated: boolean, record_id?: string, reason?: string, matched_by?: string}>}
   *   找不到批次行时**返回 updated:false**（不抛）——调用方决定要不要因此中断（当前会中断，
   *   因为"到货信息没有落点"等于她这次确认没被记下来）。
   */
  async writeAcceptance({
    batchNo = '', batchRecordId = '', actualQuantity, actualAmount, differenceAnalysis, operatorOpenId = '', correlation = {},
  }) {
    // 没有批次身份（两个都空）= "孤儿调用"（历史草稿 / 手工种的测试任务）：
    // 明确区分于"有身份但找不到行"，调用方对两者的处置不同（前者不阻塞、后者要报）。
    if (!String(batchNo || '').trim() && !String(batchRecordId || '').trim()) {
      return { updated: false, reason: 'no_batch_identity', batch_no: '' };
    }
    const target = await this.locate({ batchNo, batchRecordId });
    if (!target) {
      logWarn('purchase.batch.acceptance.no_record', { batch_no: batchNo, batch_record_id: batchRecordId });
      return { updated: false, reason: 'no_batch_record', batch_no: batchNo };
    }
    // ⚠️ 「实际数量」「发生金额」**只在拿得到有效数字时才进 values**（见方法头的 ⚠️）。
    // ⭐ 2026-10-15：那个数值判据**上移到模块级**（`numericOrNull`）—— 本文件现在有两处
    //    写数字列的地方（到货核对的 `writeAcceptance` / 退货整单金额的 `writeOrderAmount`），
    //    **判据只有一处** ✓（行为一个字没变：同一个 lambda 原样搬走）。
    const quantityValue = numericOrNull(actualQuantity);
    const amountValue = numericOrNull(actualAmount);
    const differenceValue = String(differenceAnalysis ?? '').trim();
    const values = {};
    Object.assign(values, personPatch({
      tableKey: 'purchaseOrderBatch', fieldKey: 'acceptedBy', operatorOpenId,
    }));
    if (quantityValue !== null) values.actualQuantity = quantityValue;
    if (amountValue !== null) values.actualAmount = amountValue;
    if (differenceValue) values.differenceAnalysis = differenceValue;
    // 两列都没值 = 这一次没有任何结构化验收结果可落（老草稿 / 只说话没填数）：
    // **不发那次空的 update**（往飞书写一个空对象是白跑一次调用，还可能被当异常）。
    if (Object.keys(values).length === 0) {
      logWarn('purchase.batch.acceptance.nothing_to_write', {
        batch_no: batchNo, batch_record_id: target.record_id, matched_by: target.matched_by,
      });
      return { updated: true, skipped: true, reason: 'no_actual_values', record_id: target.record_id, batch_no: batchNo };
    }
    await this.gateway.update('purchaseOrderBatch', target.record_id, values, { correlation });
    logInfo('purchase.batch.acceptance.written', {
      batch_no: batchNo,
      batch_record_id: target.record_id,
      matched_by: target.matched_by,
      // ⭐ 2026-10-08：这两个值写在同一行（`null` = 这一列这次没写）。
      actual_quantity: quantityValue,
      actual_amount: amountValue,
      difference_analysis: differenceValue || null,
      wrote_actual_quantity: quantityValue !== null,
      wrote_actual_amount: amountValue !== null,
      wrote_difference_analysis: Boolean(differenceValue),
      // 到货日仍是飞书自动字段；验收人现在是可写人员字段。
      wrote_arrival_date: false,
      wrote_inspector: Boolean(operatorOpenId),
    });
    return {
      updated: true,
      record_id: target.record_id,
      matched_by: target.matched_by,
      batch_no: batchNo,
      actual_quantity: quantityValue,
      actual_amount: amountValue,
      difference_analysis: differenceValue || null,
    };
  }


  /**
   * 「这一批的「单据」里是不是已经有这张图了」——**上传之前**先问一次。
   *
   * 为什么单列一个前置判据（而不是只在 `writeDocument` 里判）：被替换掉的
   * `writeSupplierImageAttachment` 的既有语义是「重复执行**连上传都不做**」。
   * 只在写完再判的话，第二次执行会白传一次素材（真金白银的一次飞书调用），
   * 而"上传"这一步在生产上还会因为缺 `im:resource` 权限而失败——那就把一次
   * **本该跳过的重复执行**变成了一条刺眼的失败日志。
   */
  async findDocument(batchNo, fileName = '') {
    const record = await this.findByBatchNo(batchNo);
    if (!record) return { found: false, recordId: '', exists: false, record: null };
    const field = this.gateway.table('purchaseOrderBatch')?.fields?.document;
    const cell = field ? record.fields?.[field] : undefined;
    return {
      found: true,
      recordId: record.record_id || '',
      exists: Boolean(fileName) && attachmentNames(cell).includes(fileName),
      record,
    };
  }

  /**
   * 把一张单据图（采购申请单 / 采购退货单 PNG）写进「报货批次」的「单据」。
   *
   * 规则（沿用被替换掉的 `writeSupplierImageAttachment` 的既有语义）：
   *   · **重复执行不得写出第二条** —— 同一批 + 同一个文件名已经在了就跳过（连上传都不做）；
   *   · 一批**多供应商**时各写各的图：**已有附件原样带上**再追加新的那张
   *     （飞书附件字段支持多个文件；只传新 token 会把别人的图冲掉）。
   *
   * ⚠️ 本方法**抛错**由调用方 catch（"失败不阻塞主流程"的既有行为不变）。
   */
  async writeDocument({
    batchNo, fileToken, fileName = '', correlation = {},
  }) {
    const table = this.gateway.table('purchaseOrderBatch');
    const field = table?.fields?.document;
    if (!field) throw new Error('「采购主表」未配置「我方单据」字段映射');
    const record = await this.findByBatchNo(batchNo);
    if (!record) {
      logWarn('purchase.batch.document.no_record', { batch_no: batchNo, file_name: fileName });
      return { written: false, reason: 'no_batch_record', batch_no: batchNo };
    }
    const cell = record.fields?.[field];
    const existingTokens = attachmentTokens(cell);
    if (fileName && attachmentNames(cell).includes(fileName)) {
      logInfo('purchase.batch.document.exists', {
        batch_no: batchNo, record_id: record.record_id, file_name: fileName,
      });
      return { written: false, skipped: true, record_id: record.record_id, batch_no: batchNo };
    }
    // ⚠️ **已有附件原样带上**：飞书附件字段在写入时以"这次给的列表"为准，
    //    只传新的那一个 token 会把同批其它供应商的图冲掉。
    const tokens = [...new Set([...existingTokens, fileToken])];
    await this.gateway.update('purchaseOrderBatch', record.record_id, {
      document: tokens.map((token) => ({ file_token: token })),
    }, { correlation });
    return {
      written: true,
      record_id: record.record_id,
      batch_no: batchNo,
      file_name: fileName,
      file_token: fileToken,
      document_count: tokens.length,
    };
  }

  /**
   * ⭐ 2026-11-12（业务负责人）：验收时上传的「验收单」写进主表**「对方单据」**附件列。
   *   · 与 `writeDocument` 不同：这里不覆盖「我方单据」，只追加到「对方单据」；
   *   · 已有附件原样带上（多张/多次验收不会把之前的上传冲掉）；
   *   · 同一个 file_token 重复写 ⇒ 跳过（job 重试幂等）。
   */
  async writeCounterpartyDocument({
    batchNo = '', batchRecordId = '', documents = [], correlation = {},
  } = {}) {
    const table = this.gateway.table('purchaseOrderBatch');
    const field = table?.fields?.counterpartyDocument;
    if (!field) throw new Error('「采购主表」未配置「对方单据」字段映射');
    const incoming = (Array.isArray(documents) ? documents : [])
      .map((doc) => ({
        file_token: String(doc?.fileToken || doc?.file_token || '').trim(),
        fileName: String(doc?.fileName || doc?.file_name || '').trim(),
      }))
      .filter((doc) => doc.file_token);
    if (!incoming.length) return { written: false, skipped: true, reason: 'no_documents' };
    const target = await this.locate({ batchNo, batchRecordId });
    if (!target) return { written: false, skipped: true, reason: 'no_batch_record' };
    let record = null;
    try {
      record = await this.gateway.get('purchaseOrderBatch', target.record_id);
    } catch (error) {
      logWarn('purchase.batch.counterparty_document.read_failed', {
        batch_no: batchNo, record_id: target.record_id, error: error.message,
      });
      // 不能把「飞书瞬时读不到」吞成「批次不存在」：原样抛出，保留 1254607 的 retry 判据，
      // 让统一 async job 重试；否则验收成功而验收单静默丢失。
      throw error;
    }
    if (!record) {
      logWarn('purchase.batch.counterparty_document.no_record', {
        batch_no: batchNo, record_id: target.record_id,
      });
      throw new Error('采购批次记录读不到（' + target.record_id + '）');
    }
    const existing = attachmentTokens(record.fields?.[field]);
    const next = [...existing];
    for (const doc of incoming) {
      if (!next.includes(doc.file_token)) next.push(doc.file_token);
    }
    if (next.length === existing.length) {
      return { written: false, skipped: true, record_id: target.record_id, batch_no: batchNo };
    }
    await this.gateway.update('purchaseOrderBatch', target.record_id, {
      counterpartyDocument: next.map((token) => ({ file_token: token })),
    }, { correlation });
    logInfo('purchase.batch.counterparty_document.written', {
      batch_no: batchNo, record_id: target.record_id, added: next.length - existing.length,
      document_count: next.length,
    });
    return {
      written: true,
      record_id: target.record_id,
      batch_no: batchNo,
      document_count: next.length,
      added: next.length - existing.length,
    };
  }
}

module.exports = {
  PurchaseOrderBatchService, attachmentTokens, attachmentNames,
};
