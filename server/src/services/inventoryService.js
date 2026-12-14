// ⭐ 2026-10-18（task-5）：**facade + 编排**。
//
// 本文件从 2280 行拆到 `services/inventory/` 子模块后，只留：
//   · 入口薄封装（applySale / applyPurchase / applyPurchaseReturn / applyChange / getSaleResult）
//   · 编排骨架（ensureSchema / runForStock(s) / resolveStockBehavior / resumePending）
//   · 兼容导出（下面 `module.exports` 的键名与拆分前**一个不少**）
//
// ⚠️ **只搬不改**：被搬走的执行体在 `inventory/*.js` 里**逐字节原样**（仍用 `this.`），
//    本文件末尾用 `Object.defineProperty` 把它们挂回 `InventoryService.prototype`
//    —— 与 class 方法**同一份属性描述符**（不可枚举 / 可写 / 可配置）⇒ 接口与 `this` 语义不变。
//
// 拆分去向：
//   · movements.js          行为注册表 / 方向与状态闸门（配置先行）
//   · keys.js               幂等键 / 库存键 / ledgerLink / 操作键
//   · ledger.js             库存流水与实时库存的读取与审计
//   · liveStock.js          实时库存选取与候选计算
//   · saleBatch.js          applySaleBatch
//   · purchaseBatch.js      applyPurchaseBatch
//   · purchaseReturnBatch.js applyPurchaseReturnBatch
//   · executeOperation.js   数量类执行体
//   · stateTransition.js    状态类通路
//   · samplePromotion.js    补样品通路
const path = require('node:path');
const { JsonTaskStore } = require('../infrastructure/jsonTaskStore');
const { textValue } = require('./v1BitableGateway');
const { readConfigTable } = require('./mirror/configRead');
const { SizeReferenceService, normalizeSize } = require('./sizeReferenceService');
const { OPERATION_ITEM_KEY_FIELD, validateIdempotencyKeyFields } = require('../infrastructure/idempotencyKey');
const { correlationFields } = require('../utils/correlationFields');
const {
  STOCK_MOVEMENTS,
  ADJUSTMENT_BEHAVIORS,
  LIVE_STATES,
  BEHAVIOR_SAMPLE_PROMOTION,
  MOVEMENT_SALE_DECREASE,
  MOVEMENT_PURCHASE_INCREASE,
  MOVEMENT_PURCHASE_DECREASE,
  MOVEMENT_SALE_RETURN,
  MOVEMENT_SALE_COMPENSATION,
  MOVEMENT_SALE_INCREASE,
  requireMovement,
  requireQuantityMovement,
} = require('./inventory/movements');
const {
  operationId,
  operationSourceIdOf,
  operationIdOf,
  operationItemKeyOf,
  validateOperationKeyConfigs,
  positiveInteger,
  stockKeyLabelFields,
  correlationPatch,
  movementLedgerLinkPatch,
} = require('./inventory/keys');
const { applySaleBatch } = require('./inventory/saleBatch');
const { correctSaleDetailSize } = require('./inventory/correction');
const { applyPurchaseBatch } = require('./inventory/purchaseBatch');
const { applyPurchaseReturnBatch } = require('./inventory/purchaseReturnBatch');
const { executeOperation } = require('./inventory/executeOperation');
const {
  assertNoDuplicateOperationItems,
  findOperationLedger,
  ledgerMatchesOperation,
  auditExistingOperationRecords,
  findLedger,
} = require('./inventory/ledger');
const {
  findLiveInventoryIn,
  findLiveInventory,
  candidatesFromLiveRecords,
  sampleReplacementCandidates,
  readLiveInventoryForProduct,
  sortLiveInventoryFifo,
  sortLiveInventoryForConsumption,
} = require('./inventory/liveStock');
const { inboundStatesFor, explicitInboundStates } = require('../config/inventoryStatePolicy');
const { stockShortage } = require('../config/inventoryTexts');

class InventoryService {
  constructor(options = {}) {
    if (!options.gateway) throw new Error('InventoryService requires gateway');
    this.gateway = options.gateway;
    this.sizeReferences = options.sizeReferences || new SizeReferenceService({ gateway: this.gateway });
    this.store =
      options.store ||
      new JsonTaskStore({
        dir: path.join(__dirname, '../../data/inventory_operations'),
        idField: 'operation_id',
      });
    this.queues = new Map();
    this.schemaValidation = null;
  }

  async ensureSchema() {
    if (typeof this.gateway.validateTables !== 'function') return;
    if (!this.schemaValidation) {
      this.schemaValidation = (async () => {
        const result = await this.gateway.validateTables(['behavior', 'sizeManagement', 'inventoryLedger', 'liveInventory']);
        await this.sizeReferences.validateSchema(['inventoryLedger', 'liveInventory']);
        // 增加库存必须能按「库存操作键」回查，否则 create 结果未知时只能盲重建。
        await validateIdempotencyKeyFields({
          gateway: this.gateway,
          tables: [{ tableKey: 'liveInventory', keyField: OPERATION_ITEM_KEY_FIELD }],
        });
        return result;
      })().catch((error) => {
        this.schemaValidation = null;
        throw error;
      });
    }
    return this.schemaValidation;
  }

  async resolveStockBehavior(kind) {
    const movement = requireMovement(kind);
    const fields = this.gateway.table('behavior').fields;
    // 按「行为编码」匹配：编码是稳定标识，飞书里改中文名不影响代码。
    const behaviors = await readConfigTable({ gateway: this.gateway, tableKey: 'behavior', freshness: 'fresh' });
    const matches = behaviors.filter((record) =>
      textValue(record.fields?.[fields.code]).trim() === kind);
    if (matches.length !== 1) {
      throw new Error(`行为管理中编码为「${kind}」的行为必须且只能有一条记录，请先在行为管理表补齐`);
    }
    const behavior = matches[0];
    const name = textValue(behavior.fields?.[fields.name]).trim() || kind;
    const direction = textValue(behavior.fields?.[fields.stockDirection]).trim();
    if (direction !== movement.direction) {
      throw new Error(`请将行为管理「${name}」(${kind}) 的库存方向设置为“${movement.direction}”`);
    }
    if (behavior.fields?.[fields.enabled] !== true) {
      throw new Error(`请启用行为管理中的「${name}」(${kind})`);
    }
    return { recordId: behavior.record_id, direction };
  }

  async resolveSamplePromotionBehavior() {
    const fields = this.gateway.table('behavior').fields;
    const behaviors = await readConfigTable({ gateway: this.gateway, tableKey: 'behavior', freshness: 'fresh' });
    const matches = behaviors.filter((record) =>
      textValue(record.fields?.[fields.code]).trim() === BEHAVIOR_SAMPLE_PROMOTION);
    if (matches.length !== 1) {
      throw new Error(`行为管理中编码为「${BEHAVIOR_SAMPLE_PROMOTION}」的行为必须且只能有一条记录，请先在行为管理表补齐`);
    }
    const behavior = matches[0];
    const name = textValue(behavior.fields?.[fields.name]).trim() || BEHAVIOR_SAMPLE_PROMOTION;
    if (textValue(behavior.fields?.[fields.stockDirection]).trim() !== '不影响') {
      throw new Error(`请将行为管理「${name}」(${BEHAVIOR_SAMPLE_PROMOTION}) 的库存方向设置为“不影响”`);
    }
    if (behavior.fields?.[fields.enabled] !== true) {
      throw new Error(`请启用行为管理中的「${name}」(${BEHAVIOR_SAMPLE_PROMOTION})`);
    }
    return { recordId: behavior.record_id };
  }

  async validateStockBehaviors() {
    // ⭐ 2026-11-08（issue #961）：先校验**静态配置**（不读远端）——
    //    每个行为都必须声明操作键来源（`operationKey`），缺声明 / 声明不完整 ⇒ 部署闸门直接红，
    //    而不是等到某一次写库才在运行时抛（"新增行为只改配置 + 行为表"的兜底判据）。
    validateOperationKeyConfigs(STOCK_MOVEMENTS);
    for (const kind of Object.keys(STOCK_MOVEMENTS)) await this.resolveStockBehavior(kind);
  }

  runForStock(stockKey, work) {
    const previous = this.queues.get(stockKey) || Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.queues.set(stockKey, next);
    const cleanup = () => {
      if (this.queues.get(stockKey) === next) this.queues.delete(stockKey);
    };
    next.then(cleanup, cleanup);
    return next;
  }

  /**
   * ⭐ 2026-10-13（验收提速 ①）：**一批一次写**要同时占住这一批涉及的每个 `stock_key` 的串行队列。
   *
   * 为什么不能只占一个：批量写会同时落多条记录，跨任务并发时"同一双鞋"的保护不能被绕过
   * （这正是 `runForStock` 存在的理由）。
   * ⚠️ **按 key 排序后依次占用** ⇒ 两批 key 有交集时也不会互相等待成环（有序加锁的常规做法）。
   * 单 key 的调用方（`applyChange` 等）看到的语义与改动前**逐字相同**。
   */
  runForStocks(stockKeys, work) {
    const keys = [...new Set((stockKeys || []).map((key) => String(key)))].sort();
    const acquireNext = (index) => {
      if (index >= keys.length) return work();
      return this.runForStock(keys[index], () => acquireNext(index + 1));
    };
    return acquireNext(0);
  }

  // ⚠️ 关联键走**尾部可选参数**（`options.correlation`），**不塞进 `input`**：
  //    库存引擎的业务入参形状因此一个字段都没变（既有测试对它是逐字 deepEqual 的，
  //    那条断言就是这条边界的证明）。关联键只进日志。
  applySale(input, options = {}) {
    return this.applyChange({
      ...input,
      kind: MOVEMENT_SALE_DECREASE,
      // A sale always consumes door-box stock first, then a sample. Callers
      // must not bypass that policy by choosing a source state themselves.
      state: '门盒',
      quantity: positiveInteger(input.quantity, '销售数量'),
    }, options);
  }

  async getSaleResult(salesDetailRecordId) {
    // 销售库存任务按「销售明细 record_id」作为 source_record_id 落盘；
    // 用 findOperationBySource 取，避免依赖旧 operationId 拼法。
    const operation = await this.findOperationBySource(String(salesDetailRecordId || ''));
    return operation?.status === 'completed' ? operation.result : null;
  }

  /**
   * 采购到货 → 加库存（「库存流水」+「实时库存」）。
   *
   * 入参（业务身份，**全是真实标识**）：
   *   · `purchaseBatchRecordId` —— 「报货批次」那一行的 record_id（`draft.batch_record_id`）
   *   · `purchaseBatchNo`       —— 批次号（`draft.batch_no`，上面那个拿不到时的兜底）
   *   · `arrivalTaskId`         —— 到货核对任务 id（只在"孤儿调用"时兜底）
   *   · `productRecordId` / `size` / `quantity` / `state`
   *
   * ⚠️ 2026-10-07 深夜：「采购入库」表被整表删除 ⇒ **不再有 `purchaseInboundRecordId`**。
   *    来源标识由行为注册表的 operationKey 统一生成（真实三元组）；
   *    它是**本地幂等键**，参与幂等/恢复的 `ledgerSource` 仍是 `null`。
   * ⭐ 2026-10-08 补刀：业务负责人把「库存流水.关联采购」改成了指向**「报货批次」**
   *    ⇒ 这条流水**多写一个**「关联采购」= `purchaseBatchRecordId`（走 `ledgerLink`，
   *      **只写不查**；拿不到就不写整列）。`purchaseBatchRecordId` 从此有**两个去处**：
   *      ① 参与本地三元组幂等键；② 作为远端关联值写进「关联采购」。两者互不替代。
   *
   * ⚠️ **`state` 是"看当前库存算出来的"（没有样品→样品，有→门盒）⇒ 重放时必然算得不一样**：
   *    第一次入库那一双样品已经把「实时库存」改了。所以重放**不能**拿重算的 state 去比对
   *    （`applyChange` 会抛「内容与首次提交不一致」——那是它的职责，别放宽它）。
   *    ⇒ 这里先按**来源标识**回查一次本地库存任务（`findOperationBySource`，与工作台
   *      「按实际盘点数」调库用的是同一条通路）：**有就用它自己记下的 state**（事实优先），
   *      没有才用调用方给的 / 默认值。这样"崩溃恢复重放"与"首次提交"走的是同一份 state。
   */
  async applyPurchase(input, options = {}) {
    // 来源身份由行为注册表的 `operationKey` 声明（真实三元组），这里只调统一入口：
    // 同一份输入在 applyChange 里会算出**逐字相同**的 sourceRecordId / operationId。
    const sourceRecordId = operationSourceIdOf(STOCK_MOVEMENTS[MOVEMENT_PURCHASE_INCREASE], input);
    const existing = await this.findOperationBySource(sourceRecordId);
    return this.applyChange({
      ...input,
      kind: MOVEMENT_PURCHASE_INCREASE,
      state: existing?.state || input.state || '门盒',
      quantity: positiveInteger(input.quantity, '采购入库数量'),
    }, options);
  }

  /**
   * ⭐ 2026-10-11：**采购退货 → 扣库存**（扫码页退货那条链路唯一允许走的库存入口）。
   *
   * 它就是 `applyChange` 的一层**薄封装**（和 `applyPurchase` 对入库那样）：
   *   · `kind` = `MOVEMENT_PURCHASE_DECREASE`（**库存行为编码不在这里写死**，
   *     由注册表 `STOCK_MOVEMENTS` 决定扣哪些状态 —— 现存口径 = 门盒 + 样品 + 仓库）；
   *   · 来源标识 = 真实三元组（行为注册表 operationKey）；
   *   · `state` 与 `applyPurchase` 同一条纪律：**先按来源回查本地任务**，重放时用它自己
   *     记下的那一份（否则重放会拿"重新算出来的 state"去比对，被 `applyChange`
   *     的"内容与首次提交不一致"当场拦下）。
   *
   * 🔴 **超库存由 `applyChange` 兜底**：现有数量 < 要退的数量 ⇒ **当场抛错**、
   *    一双都不动（绝不退成负数）。所以"退能退的"必须在**调用方**先把 `quantity`
   *    算成 `min(她说要退的, 现有)` —— 本方法不做业务判断、不夹取、不静默少扣。
   */
  async applyPurchaseReturn(input, options = {}) {
    const sourceRecordId = operationSourceIdOf(STOCK_MOVEMENTS[MOVEMENT_PURCHASE_DECREASE], input);
    const existing = await this.findOperationBySource(sourceRecordId);
    return this.applyChange({
      ...input,
      kind: MOVEMENT_PURCHASE_DECREASE,
      state: existing?.state || input.state || '门盒',
      quantity: positiveInteger(input.quantity, '采购退货数量'),
    }, options);
  }

  async applyChange(input, options = {}) {
    if (!input.productRecordId) throw new Error('库存变化缺少商品 record_id');
    // 配置驱动的闸门：状态类行为（方向=不影响，含转冻结/转释放门盒/两个"转"）不许走数量通路。
    // 放在来源派生与任何远端读写之前（报错顺序与原实现一致：先拦"走错通路"）。
    const movement = requireQuantityMovement(input.kind);
    // ⭐ 2026-11-08（issue #961）：来源身份**只由行为注册表声明**（`operationKey`）——
    //    来源字段缺失按配置抛明确错误（**绝不编 id**）；写入件里不再有 per-behavior 的来源拼法。
    const sourceRecordId = operationSourceIdOf(movement, input);
    const id = operationIdOf(movement, input);
    const size = normalizeSize(input.size);
    const quantity = positiveInteger(input.quantity, '变动数量');
    const state = String(input.state || '门盒');
    if (!LIVE_STATES.includes(state)) throw new Error('库存所属状态无效');
    const explicitState = options.statePolicy === 'explicit' || input.statePolicy === 'explicit';
    // ⭐ 2026-11-11：内部库存键不再含状态（状态只做展示/统计）。
  const stockKey = `${input.productRecordId}|${size}`;
    // 关联键：落进本地任务记录，**重放/续跑时用它自己的那一份**（不是当前请求的）——
    // 这正是为什么不走 AsyncLocalStorage：resumePending 会把上一笔单的操作放到这次请求里跑。
    const correlation = correlationFields(options.correlation);
    return this.runForStock(stockKey, async () => {
      await this.ensureSchema();
      const sizeReference = await this.sizeReferences.resolveByNumber(size);
      await this.resumePending(stockKey);
      let operation = await this.store.get(id);
      if (operation) {
        if ([2, 3].includes(operation.schema_version) && (
          operation.kind !== input.kind || operation.product_record_id !== input.productRecordId ||
          operation.size !== size || operation.state !== state || operation.quantity !== quantity
        )) throw new Error(`来源明细 ${sourceRecordId} 的库存操作内容与首次提交不一致`);
        if (operation.schema_version === 4 && (
          operation.kind !== input.kind || operation.product_record_id !== input.productRecordId ||
          operation.size !== size || operation.quantity !== quantity
        )) throw new Error(`来源明细 ${sourceRecordId} 的库存操作内容与首次提交不一致`);
      } else {
        const behavior = await this.resolveStockBehavior(input.kind);
        // 没有来源字段的动作（例如采购退货）拿不到"远端已经写过这条流水"的证明，
        // 只能靠本地任务日志恢复；见 STOCK_MOVEMENTS 里那条注释。
        const existingLedger = movement.ledgerSource
          ? await this.findLedger(movement.ledgerSource, sourceRecordId, behavior.recordId)
          : null;
        if (existingLedger) {
          throw new Error(`来源明细 ${sourceRecordId} 已有库存流水，但缺少可恢复任务，请人工核对实时库存`);
        }
        const delta = behavior.direction === '减少' ? -quantity : quantity;
        const allLiveRecords = await this.readLiveInventoryForProduct(input.productRecordId);
        // 看库存不看状态；写库存时状态参与：
        //   · 减少 → 门盒/空状态优先，样品最后，同优先级 FIFO
        //   · 增加 → 同编号所有尺码合计为 0 时第一双样品，其余门盒；否则全部门盒
        const liveRecords = this.sortLiveInventoryForConsumption(
          this.findLiveInventoryIn(allLiveRecords, input.productRecordId, sizeReference.recordId),
        );
        const currentQuantity = liveRecords.length;
        if (delta < 0 && currentQuantity < quantity) {
          // 文案里的状态来自注册表（销售是"门盒和样品"，采购退货是"门盒、样品和仓库"），
          // 不再写死——写死的文案会在退货时告诉她"门盒和样品不足"，而仓库里其实有货。
          throw new Error(stockShortage({
            states: [null], liveInventoryTableName: this.gateway.table('liveInventory').tableName,
            productRecordId: input.productRecordId, size, quantity, currentQuantity,
          }));
        }
        const selected = delta < 0 ? liveRecords.slice(0, quantity) : [];
        const stateField = this.gateway.table('liveInventory').fields.state;
        const sampleConsumed = selected.filter((record) =>
          textValue(record.fields?.[stateField]) === '样品').length;
        const targetQuantity = currentQuantity + delta;
        let createdStates = [];
        if (delta > 0) {
          if (explicitState) {
            createdStates = explicitInboundStates(state, quantity);
          } else if (input.kind === MOVEMENT_PURCHASE_INCREASE) {
            // 2026-11-18：采购验收可显式指定样品尺码；不再自动第一双。
            // 2026-12-03：选样品改为可选 —— 没指定 ⇒ 本次全部门盒（不建样品）。
            const sampleSize = Number(input.sampleSize);
            const hasSample = allLiveRecords.some((record) =>
              textValue(record?.fields?.[stateField]).trim() === '样品');
            const makeSample = !hasSample && Number.isSafeInteger(sampleSize)
              && sampleSize > 0 && Number(size) === sampleSize;
            createdStates = makeSample
              ? ['样品', ...Array.from({ length: Math.max(0, quantity - 1) }, () => '门盒')]
              : Array.from({ length: quantity }, () => '门盒');
          } else {
            // 非采购验收的增加（销售退货回库等）仍沿用原规则。
            createdStates = inboundStatesFor({ existingTotal: allLiveRecords.length, quantity });
          }
        }
        operation = await this.store.create({
          operation_id: id,
          type: 'inventory_change',
          schema_version: 4,
          status: 'prepared',
          kind: input.kind,
          stock_key: stockKey,
          // 人类可读那串：抄**这次已经读到的**实时库存记录上的「库存键」（零额外请求）。
          // 减少方向抄的是**要扣掉的那一双**；增加方向（采购入库）抄同款同码已有的那一双。
          ...stockKeyLabelFields({
            // 增加、且这一款店里一双都没有（第一双新品）→ 两个都是 undefined → unavailable。
            record: selected[0] || liveRecords[0],
            fieldName: this.gateway.table('liveInventory').fields.stockKey,
            fallback: options.stockKeyLabel,
          }),
          ...correlationPatch(correlation),
          product_record_id: input.productRecordId,
          size,
          size_record_id: sizeReference.recordId,
          state: createdStates[0] || state,
          created_states: createdStates,
          quantity,
          direction: behavior.direction,
          behavior_record_id: behavior.recordId,
          source_record_id: sourceRecordId,
          // ⭐ 2026-10-08：`ledgerLink` 那列要写的**远端关联值**也要落进本地任务
          //    （采购加库存 = 报货批次那一行的 record id）—— 流水只创建一次，
          //    崩溃后 `resumePending` 补写的那一次必须有得写，否则重放的那条会静默丢关联。
          //    ⚠️ 它**不是幂等判据**（幂等仍是 `source_record_id` + `operationId`），只是载荷。
          ...movementLedgerLinkPatch(movement, input),
          occurred_at: Number(input.occurredAt || Date.now()),
          // 谁做的这次调整（人工调整时由工作台传入飞书 open_id）。
          // ⚠️ 「库存流水」目前**没有「操作人」列**（2026-10-06 只读核过测试 Base：
          // 库存键/库存行为/编号/尺码/变动数量/关联销售/关联采购/创建时间/更新时间），
          // 所以只落**本地任务日志 + 结构化日志**，不往远端写；那两处已经能回答"谁调的"。
          // 等「库存流水」加了「操作人」列，在这里补一个 ledgerSource 同级的映射即可。
          operator_open_id: input.operatorOpenId || '',
          live_record_ids: selected.map((record) => record.record_id),
          sample_consumed_quantity: sampleConsumed,
          removed_live_record_ids: [],
          created_live_record_ids: [],
          current_quantity: currentQuantity,
          target_quantity: targetQuantity,
        });
      }
      return this.executeOperation(operation);
    });
  }

  async findOperationBySource(sourceRecordId) {
    const matches = (await this.store.list()).filter((record) => record.source_record_id === sourceRecordId);
    if (matches.length > 1) {
      throw new Error(`来源 ${sourceRecordId} 存在多条库存任务，请人工核对`);
    }
    return matches[0] || null;
  }

  async resumePending(stockKey) {
    const pending = (await this.store.list()).filter(
      (record) => record.type === 'inventory_change' &&
        (record.stock_key === stockKey || String(record.stock_key || '').startsWith(`${stockKey}|`)) && record.status !== 'completed'
    );
    for (const operation of pending.reverse()) {
      await this.executeOperation(operation);
    }
  }
}

// ── facade：把 `inventory/**` 里的执行体挂回原型 ─────────────────────────────────
// 属性描述符与 class 方法一致（不可枚举 / 可写 / 可配置）；方法体仍用 `this.`，
// 所以"实例方法被替身 / 子类覆盖"的既有测试语义与拆分前相同。
for (const [name, method] of Object.entries({
  applySaleBatch,
  correctSaleDetailSize,
  applyPurchaseBatch,
  applyPurchaseReturnBatch,
  executeOperation,
  assertNoDuplicateOperationItems,
  findOperationLedger,
  ledgerMatchesOperation,
  auditExistingOperationRecords,
  findLedger,
  findLiveInventoryIn,
  findLiveInventory,
  candidatesFromLiveRecords,
  sampleReplacementCandidates,
  readLiveInventoryForProduct,
  sortLiveInventoryFifo,
  sortLiveInventoryForConsumption,
})) {
  Object.defineProperty(InventoryService.prototype, name, {
    value: method,
    writable: true,
    configurable: true,
  });
}

module.exports = {
  InventoryService,
  operationId,
  // ⭐ 2026-11-08（issue #961）：操作键统一入口——测试 / 排查脚本用**同一个函数**算键，
  // 而不是在别处再抄一份格式（抄了就会漂移）。
  operationSourceIdOf,
  operationIdOf,
  operationItemKeyOf,
  validateOperationKeyConfigs,
  STOCK_MOVEMENTS,
  ADJUSTMENT_BEHAVIORS,
  // 状态值域从这里导出，避免「实时库存」的状态清单在别处再抄一份（抄了就会漂移）。
  LIVE_STATES,
  MOVEMENT_PURCHASE_DECREASE,
  // 销售出库的行为编码。导出它只为让「库存真的动了」那条正向日志
  //（`sales.inventory.applied`）写**编码**，而不是在别的文件里再抄一份字面量。
  MOVEMENT_SALE_DECREASE,
  MOVEMENT_SALE_RETURN,
  MOVEMENT_SALE_COMPENSATION,
  MOVEMENT_SALE_INCREASE,
};
