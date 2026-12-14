'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { PROCUREMENT_PAGE } = require('../config/procurementPage');
const { PURCHASE_BEHAVIORS } = require('../config/purchaseBehaviors');
const { textValue, linkedRecordIds } = require('./v1BitableGateway');
const { KeyedSerialQueue } = require('../infrastructure/keyedSerialQueue');
const { correlationFields } = require('../utils/correlationFields');
const { logInfo, logWarn } = require('../utils/logger');

/**
 * ⭐ 2026-12-03（业务负责人）：「在现在展示的已报货批次上，再增加一个**整批删除**」。
 *
 * 口径（她当天逐字）：
 *   · 展示逻辑不变，只加删除；
 *   · 处于**报货（铺货）状态**的才可删；
 *   · 影响的表**只有「供应主表」和「采购明细」**——P交易明细 / 库存流水 / 实时库存都不受影响。
 *
 * 所以本 service **只写两张表**，顺序固定：
 *   ① `deleteBatch('purchaseRequest', 本批全部明细)`
 *   ② `delete('purchaseOrderBatch', 主表那一行)`
 * 先明细后主表：反过来的话明细会变成孤儿（主表那一行没了，明细的「报货批次号」指向空）。
 *
 * 🔴 三位守卫（都可配，默认开）：
 *   · 报货人 = 当前登录人（与已报货列表同一判据）；
 *   · 发生行为 = 报货（验收后会变成入库、退货是退货 ⇒ 自动不可删）；
 *   · 「已入库数量」合计 = 0（只读兜底：防"库存加了、发生行为还没改成入库"的异常半验收批）。
 *
 * 🔴 幂等：同一批次重复删 ⇒ 主表找不到 ⇒ 当"已经删掉"成功返回（不报错、不重复删）。
 *
 * 本文件**不碰**其他任何表；连库存/交易的 service 都不 require（源码哨兵钉住）。
 */

const personIdsOf = (value) => {
  if (Array.isArray(value)) return value.flatMap(personIdsOf);
  if (!value || typeof value !== 'object') return [];
  return typeof value.id === 'string' && value.id ? [value.id] : [];
};

/** Lookup / 数字单元格 → 求和（报货批次理论上恒为 0；读不懂按 0，不猜）。 */
const sumCellNumbers = (value) => {
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + sumCellNumbers(item), 0);
  if (value == null || value === '') return 0;
  if (typeof value === 'object') {
    if (Array.isArray(value.value)) return sumCellNumbers(value.value);
    if (value.value != null) return sumCellNumbers(value.value);
    if (value.text != null) return sumCellNumbers(value.text);
    return 0;
  }
  const number = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : 0;
};

const reject = (code, message) => ({ ok: false, code, message });

/**
 * @param {object} deps
 * @param {object} deps.gateway         V1BitableGateway
 * @param {object} [deps.schema]        默认 V1_BITABLE_SCHEMA
 * @param {object} [deps.config]        默认 PROCUREMENT_PAGE（读它的 batchDelete 段）
 * @param {object} deps.orderBatches    PurchaseOrderBatchService（findByBatchNo）
 * @param {object} deps.references      V1ReferenceResolver（resolveBehavior）
 * @param {object} [deps.batchLocator]  PurchaseBatchLocator（markBatchDeleted）
 * @param {Function} [deps.snapshot]    删前快照（默认写本地 JSON；用例可注入）
 * @param {object} [deps.queue]         与「修改」共用的串行队列（同一批次改/删不并行）
 * @param {Function} [deps.now]
 */
const createProcurementDeleteService = ({
  gateway, schema = V1_BITABLE_SCHEMA, config = PROCUREMENT_PAGE,
  orderBatches, references, batchLocator, snapshot, queue, now = () => Date.now(),
} = {}) => {
  if (!gateway) throw new Error('procurementDeleteService 需要 gateway');
  if (!orderBatches) throw new Error('procurementDeleteService 需要 orderBatches');
  if (!references) throw new Error('procurementDeleteService 需要 references');
  const settings = config?.batchDelete || {};
  const texts = settings.texts || {};
  const events = settings.events || {};
  const guards = settings.guards || {};
  const runQueue = queue || new KeyedSerialQueue();

  const batchFields = () => schema.tables?.purchaseOrderBatch?.fields || {};
  const detailFields = () => schema.tables?.purchaseRequest?.fields || {};

  /** 本批明细：优先走「供应主表.采购明细」双向关联；老批次没有关联时**严格按批次号关联**过滤。 */
  const readDetails = async (batch) => {
    const detailIds = linkedRecordIds(batch?.fields?.[batchFields().details]);
    if (detailIds.length) {
      const rows = typeof gateway.getBatch === 'function'
        ? await gateway.getBatch('purchaseRequest', detailIds)
        : (await gateway.listAll('purchaseRequest')).filter((row) => detailIds.includes(row.record_id));
      return rows || [];
    }
    const batchField = detailFields().batchNo;
    if (!batchField) return [];
    const all = await gateway.listAll('purchaseRequest');
    return (all || []).filter((row) => linkedRecordIds(row?.fields?.[batchField]).includes(batch.record_id));
  };

  /** 已入库数量合计（只读兜底；字段没配 ⇒ 跳过，记 warn）。 */
  const inboundQuantityOf = (rows) => {
    const fieldName = schema.tables?.purchaseRequest?.readOnlyFields?.arrivedQuantity?.name;
    if (!fieldName) return { known: false, total: 0 };
    const total = (rows || []).reduce((sum, row) => sum + sumCellNumbers(row?.fields?.[fieldName]), 0);
    return { known: true, total };
  };

  const precheck = async ({ openId, batchNo } = {}) => {
    const wanted = String(batchNo || '').trim();
    if (!wanted) return reject('batch_missing', texts.batchMissing);
    const batch = await orderBatches.findByBatchNo(wanted);
    // 找不到 = 已经删过了（幂等）；路由按"已删除"回执，不当失败。
    if (!batch) return { ok: false, code: 'batch_not_found', message: texts.alreadyDeleted, alreadyDeleted: true };
    const reporter = String(openId || '').trim();
    if (guards.requireReporter !== false) {
      // 2026-12-14：按人判断统一走人员字段配置（跨应用 open_id 名空间）。
      // eslint-disable-next-line global-require
      const { personFieldMatches } = require('./personFieldService');
      const allowed = personFieldMatches({
        tableKey: 'purchaseOrderBatch', fieldKey: 'reportedBy',
        value: batch.fields?.[batchFields().reportedBy], operatorOpenId: reporter,
      });
      if (!allowed) return reject('not_owner', texts.notOwner);
    }
    if (guards.requireOrderBehavior !== false) {
      const orderBehavior = await references.resolveBehavior(PURCHASE_BEHAVIORS.order);
      const ids = linkedRecordIds(batch.fields?.[batchFields().behavior]);
      if (!orderBehavior?.recordId || !ids.includes(orderBehavior.recordId)) {
        return reject('not_deletable', texts.notDeletable);
      }
    }
    const details = await readDetails(batch);
    const maxDetails = Number(guards.maxDetails) || 500;
    if (details.length > maxDetails) {
      return reject('too_many', String(texts.tooMany || '').replace('{count}', String(details.length)));
    }
    if (guards.requireNoInbound !== false) {
      const inbound = inboundQuantityOf(details);
      if (!inbound.known) {
        logWarn('procurement.delete.inbound_guard_unavailable', {
          batch_no: wanted, hint: 'schema 没有「已入库数量」只读字段 ⇒ 本次跳过入库兜底（其余守卫照常）',
        });
      } else if (inbound.total > 0) {
        return reject('already_inbound', texts.alreadyInbound);
      }
    }
    return { ok: true, batch, details, detailIds: details.map((row) => row.record_id).filter(Boolean) };
  };

  const writeSnapshot = async ({ batch, details, openId, batchNo }) => {
    if (typeof snapshot === 'function') return snapshot({ batch, details, openId, batchNo });
    if (settings.snapshot?.enabled === false) return null;
    const dir = String(settings.snapshot?.dir || '').trim();
    if (!dir) return null;
    await fs.mkdir(dir, { recursive: true });
    const safe = String(batchNo).replace(/[^A-Za-z0-9_-]/g, '_');
    const file = path.join(dir, `${safe}-${new Date(now()).toISOString().replace(/[:.]/g, '-')}.json`);
    await fs.writeFile(file, JSON.stringify({
      deleted_at: new Date(now()).toISOString(),
      operator_open_id: String(openId || ''),
      batch_no: batchNo,
      batch_record_id: batch.record_id,
      batch_fields: batch.fields || {},
      detail_count: (details || []).length,
      details: (details || []).map((row) => ({ record_id: row.record_id, fields: row.fields || {} })),
    }, null, 2));
    return file;
  };

  const markMappingDeleted = async (batchNo) => {
    if (settings.markLocalMappingDeleted === false) return;
    if (!batchLocator || typeof batchLocator.markBatchDeleted !== 'function') return;
    try {
      await batchLocator.markBatchDeleted(batchNo);
    } catch (error) {
      logWarn('procurement.delete.mapping_mark_failed', { batch_no: batchNo, error: error?.message });
    }
  };

  const removeOnce = async ({ openId, batchNo, requestId = '' } = {}) => {
    const wanted = String(batchNo || '').trim();
    logInfo(events.requested || 'procurement.delete.requested', {
      request_id: requestId, batch_no: wanted, operator_open_id: String(openId || ''),
    });
    const checked = await precheck({ openId, batchNo: wanted });
    if (!checked.ok) {
      if (checked.alreadyDeleted) {
        // 幂等：批次已经不在 ⇒ 当"已删掉"回执（她再点一次不会报错）
        return { ok: true, alreadyDeleted: true, batchNo: wanted, detailCount: 0, message: checked.message };
      }
      logInfo(events.rejected || 'procurement.delete.rejected', {
        request_id: requestId, batch_no: wanted, code: checked.code,
        operator_open_id: String(openId || ''),
      });
      return { ok: false, code: checked.code, message: checked.message };
    }
    const batch = checked.batch;
    const correlation = correlationFields({ batch_no: wanted });
    const snapshotFile = await writeSnapshot({
      batch, details: checked.details, openId, batchNo: wanted,
    }).catch((error) => {
      logWarn('procurement.delete.snapshot_failed', { batch_no: wanted, error: error?.message });
      return null;
    });
    // ① 明细（一次批量删；部分失败由 gateway 如实抛，主表不会被动到）
    if (checked.detailIds.length) {
      await gateway.deleteBatch('purchaseRequest', checked.detailIds, { correlation });
    }
    // ② 主表
    await gateway.delete('purchaseOrderBatch', batch.record_id, { correlation });
    await markMappingDeleted(wanted);
    logInfo(events.deleted || 'procurement.delete.deleted', {
      request_id: requestId, batch_no: wanted, batch_record_id: batch.record_id,
      detail_count: checked.detailIds.length, operator_open_id: String(openId || ''),
      snapshot_file: snapshotFile || '',
    });
    return {
      ok: true, batchNo: wanted, detailCount: checked.detailIds.length, snapshotFile: snapshotFile || '',
      message: String(texts.done || '').replace('{batchNo}', wanted),
    };
  };

  /** 同一批次与「修改」共用一把队列键 ⇒ 改到一半不会被删掉（反之亦然）。 */
  const remove = (input = {}) => runQueue.run(
    `procurement-modify:${String(input.batchNo || '')}`,
    () => removeOnce(input),
  );

  return { precheck, remove };
};

module.exports = { createProcurementDeleteService };
