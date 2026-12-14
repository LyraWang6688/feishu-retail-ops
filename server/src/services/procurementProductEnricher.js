'use strict';

/**
 * 采购页「货品信息」反查/归一化（读模型 + 提交共用一份，**避免第二套实现**）。
 *
 * 🔴 为什么需要它（2026-10-28 真测试 Base 集成验证发现的 Bug-2）：
 *   `V1BitableGateway.getBatch`（飞书 `records/batch_get`）返回的单元格形状与**列表接口不同**：
 *     · 公式 / 文本列：`{ type: 1, value: [{ text: '…' }] }`（**没有顶层 `text`**）；
 *     · 关联列：`{ link_record_ids: ['rec…'] }`（**没有显示文本**，列表接口才有 `text`）。
 *   ⇒ 直接 `String()` 会得到 `[object Object]`、颜色/显示名取不到（页面卡片颜色空、报货单图缺颜色）。
 *
 * 本模块只做两件事：
 *   ① 把 batch 形状归一化成文本（`{type,value:[{text}]}` → `'…'`）；
 *   ② 颜色是**关联列**（指向「颜色管理」），显示名要按 link id 再批量读一次颜色管理表。
 *
 * ⚠️ 只读：不写任何表；输入是 record_id 列表，输出是页面/载荷要用的纯字段。
 */

const { textOf } = require('./procurementPageData');
const { linkedRecordIds } = require('./v1Gateway/cells');
const { logWarn } = require('../utils/logger');
const { readConfigTable } = require('./mirror/configRead');
const { resolveProductActions } = require('./scanPageProductActions');
const { PRODUCT_ACTIONS } = require('../config/scanPageProductActions');
const { isDelistedRecord } = require('./productLifecycle');

/** batch_get 形状 → 纯文本（兼容 `{type,value:[…]}` / `[{text}]` / 字符串 / 数字）。 */
const batchTextOf = (value) => textOf(value);

/**
 * @param {object} deps
 * @param {object} deps.gateway  `V1BitableGateway`
 * @param {object} deps.schema   `V1_BITABLE_SCHEMA`
 * @param {object} [deps.logger] 可注入（用例断言 warn）
 */
const createProductEnricher = ({ gateway, schema, logger = { logWarn } } = {}) => {
  const warn = typeof logger.logWarn === 'function' ? logger.logWarn : () => {};
  const productFields = () => (schema?.tables?.product?.fields) || {};
  const productReadOnlyFields = () => (schema?.tables?.product?.readOnlyFields) || {};
  const colorFields = () => (schema?.tables?.color?.fields) || {};

  /** 颜色 link id 列表 → 颜色名（一次 `getBatch('color')`；读不到 ⇒ 空串，不猜）。 */
  const colorNamesOf = async (colorIds) => {
    const unique = [...new Set((colorIds || []).filter(Boolean))];
    if (!unique.length) return new Map();
    try {
      let records = [];
      try {
        const allColors = await readConfigTable({ gateway, tableKey: 'color' });
        const byId = new Map((allColors || []).map((record) => [String(record.record_id), record]));
        records = unique.map((id) => byId.get(String(id))).filter(Boolean);
      } catch (error) {
        // 配置快照不可用（测试替身/极端故障）时保留按 ID 的兼容读法。
      }
      // 兼容只有 getBatch 的旧替身；生产正常走统一配置快照。
      if (!records.length && typeof gateway.getBatch === 'function') {
        records = await gateway.getBatch('color', unique);
      }
      const nameField = colorFields().name;
      return new Map((records || []).map((record) => [
        String(record.record_id), batchTextOf(record.fields?.[nameField]).trim(),
      ]));
    } catch (error) {
      // 颜色表读不到 ⇒ 颜色留空（页面标题只是少一段，不影响其他字段）；如实记一条 warn
      warn('procurement.page.color_lookup_failed', { error: String(error?.message || error) });
      return new Map();
    }
  };

  /** 一条「货品信息」记录（batch 形状）→ 归一化 DTO。 */
  const normalize = (record, colorNames = new Map()) => {
    const fields = record?.fields || {};
    const mapping = productFields();
    const colorIds = linkedRecordIds(fields[mapping.color]);
    const actions = resolveProductActions({
      schema, product: record, productId: String(record?.record_id || ''),
      config: { productActions: PRODUCT_ACTIONS },
    });
    return {
      productRecordId: String(record?.record_id || ''),
      number: batchTextOf(fields[mapping.number]).trim(),
      itemNo: batchTextOf(fields[mapping.itemNo]).trim(),
      color: colorNames.get(colorIds[0]) || '',
      colorRecordId: colorIds[0] || '',
      supplierRecordId: linkedRecordIds(fields[mapping.supplier])[0] || '',
      category: batchTextOf(fields[mapping.category]).trim().toUpperCase(),
      // 2026-12-14：采购预估金额用「货品信息.成本」× 勾选数量。
      cost: Number(batchTextOf(fields[mapping.cost])) || Number(fields[mapping.cost]) || 0,
      createdAt: Number(batchTextOf(fields[mapping.createdAt])) || null,
      // 只读公式列：实时库存状态（门盒/样品），按货品 record_id 直接取。
      realtimeStockStatus: batchTextOf(fields[productReadOnlyFields().realtimeStockStatus?.name]).trim(),
      delisted: isDelistedRecord(record),
      ...actions,
    };
  };

  /**
   * 按 record_id 批量反查并归一化（返回 `Map<recordId, dto>`）。
   * @param {string[]} recordIds
   */
  const enrich = async (recordIds = [], options = {}) => {
    const ids = [...new Set((recordIds || []).filter(Boolean))];
    if (!ids.length) return new Map();
    let records = [];
    const preferBatch = options.preferBatch === true && typeof gateway.getBatch === 'function';
    if (preferBatch) {
      // 手动扫码只认单个 recordId：直接 batch_get，避免为一条货品整表读 728 行。
      records = await gateway.getBatch('product', ids);
    } else {
      try {
        const allProducts = await readConfigTable({ gateway, tableKey: 'product' });
        const byId = new Map((allProducts || []).map((record) => [String(record.record_id), record]));
        records = ids.map((id) => byId.get(String(id))).filter(Boolean);
      } catch (error) {
        // 兼容只有 getBatch 的旧替身；生产正常走统一配置快照。
      }
      if (!records.length && typeof gateway.getBatch === 'function') {
        records = await gateway.getBatch('product', ids);
      }
    }
    const colorIds = (records || []).flatMap((record) => linkedRecordIds(record?.fields?.[productFields().color]));
    const colorNames = await colorNamesOf(colorIds);
    return new Map((records || []).map((record) => [String(record.record_id), normalize(record, colorNames)]));
  };

  return { enrich, normalize, colorNamesOf, batchTextOf };
};

module.exports = { createProductEnricher, batchTextOf };
