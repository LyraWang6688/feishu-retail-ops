'use strict';

/**
 * 采购页**只读读模型**（一个模块只干一件事：把飞书原始记录读成页面要的结构）。
 *
 * 边界：
 *   · 只读 —— 本模块**不出现**任何 `gateway.create/update`（提交走 `procurementPageSubmitService`）；
 *   · 字段名一律从 `config/v1BitableSchema.js` 的语义键解析（不写死中文列名）；
 *   · 分组 / 窗口 / 统计这些**纯逻辑**在 `services/procurementPageData.js`（本文件只做 I/O + 判据注入）；
 *   · 交易类型判据**复用 `config/salesMovements.js`**（行为表里认不出 ⇒ 不计入，不猜）。
 *
 * 补货读两个来源（2026-11-21）：
 *   · 销售明细（近 7 天、库存数量=0）→ 现货 / 预订；
 *   · 采购明细（数量 - 已入库数量 > 0）→ 未到货。
 */

const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { PROCUREMENT_PAGE } = require('../config/procurementPage');
const { PURCHASE_BEHAVIORS } = require('../config/purchaseBehaviors');
const { isSalesTradeType, tradeTypeCodeFromLabel } = require('../config/salesMovements');
const { createProductEnricher } = require('./procurementProductEnricher');
const { filterActiveProductsFor } = require('./productLifecycle');
const { logInfo, logWarn } = require('../utils/logger');
const { readConfigTable } = require('./mirror/configRead');
const { textOf, buildReplenishView } = require('./procurementPageData');
const { linkedRecordIds } = require('./v1Gateway/cells');
const { buildNewProductsView } = require('./procurementPageNewProductsData');
const { createPageReadPolicy } = require('./pageReadPolicy');

const fill = (template, values) => String(template || '').replace(/\{(\w+)\}/g, (match, key) => (
  Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
));
const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });

const createProcurementPageService = (options = {}) => {
  const gateway = options.gateway || null;
  const schema = options.schema || V1_BITABLE_SCHEMA;
  const config = options.config || PROCUREMENT_PAGE;
  const now = options.now || (() => Date.now());
  const logger = options.logger || { logInfo, logWarn };
  const info = typeof logger.logInfo === 'function' ? logger.logInfo : () => {};
  const warn = typeof logger.logWarn === 'function' ? logger.logWarn : () => {};
  if (!gateway) throw new Error('procurementPageService 需要 gateway');

  const salesFields = () => (schema.tables?.salesDetail?.fields) || {};
  const purchaseBatchFields = () => (schema.tables?.purchaseOrderBatch?.fields) || {};
  const supplierFields = () => (schema.tables?.supplier?.fields) || {};
  // 供应商名 + 供应商管理.库存（采购页供应商 tab 按库存从大到小排）
  const loadSupplierInfo = async () => {
    const fields = supplierFields();
    const rows = await readConfigTable({ gateway, tableKey: 'supplier' });
    const map = new Map();
    for (const row of rows || []) {
      const name = textOf(row?.fields?.[fields.name]).trim();
      if (!row?.record_id || !name) continue;
      const rawStock = row.fields?.[fields.stock];
      const stock = rawStock === '' || rawStock == null ? null : Number(rawStock);
      map.set(String(row.record_id), { name, stock: Number.isFinite(stock) ? stock : null });
    }
    return map;
  };
  const purchaseFields = () => ({
    ...(schema.tables?.purchaseRequest?.fields || {}),
    ...Object.fromEntries(Object.entries(schema.tables?.purchaseRequest?.readOnlyFields || {})
      .map(([key, value]) => [key, value?.name || value])),
  });
  const enricher = options.enricher || createProductEnricher({ gateway, schema, logger });
  const productFields = () => (schema.tables?.product?.fields) || {};
  // 货品只读公式列（如「实时库存状态」）也要能读；只在读模型用，绝不进入写入字段集。
  const productReadFields = () => ({
    ...productFields(),
    ...Object.fromEntries(Object.entries(schema.tables?.product?.readOnlyFields || {})
      .map(([key, value]) => [key, value?.name || value])),
  });
  const productPurchaseFieldNames = () => {
    const fields = productFields();
    const readOnly = productReadFields();
    return [fields.number, fields.itemNo, fields.color, fields.category, fields.supplier, fields.createdAt,
      fields.delisted, fields.completeness, fields.tagCompleteness, fields.sampleImage, readOnly.realtimeStockStatus]
      .filter(Boolean);
  };
  // #1707 P0：页面读预算（单次 8s / 整页 12s），复用统一瞬时判据；异步 job 不经过这里。
  const pageRead = options.pageReadPolicy || createPageReadPolicy({
    sleep: options.sleep,
    retry: options.readRetry || undefined,
  });
  // 上层统一重试；gateway 内层必须关闭，避免 1254607 时嵌套成 4 次、每次十几秒。
  const listByFilterWithRetry = (tableKey, filter, fieldNames = []) => pageRead.read(
    `procurement_filter:${tableKey}`,
    () => gateway.listByFilter(tableKey, filter, {
      retry: false, ...(fieldNames.length ? { fieldNames } : {}),
    }),
  );
  const listAllWithRetry = (tableKey, fieldNames = []) => pageRead.read(
    `procurement:${tableKey}`,
    () => gateway.listAll(tableKey, {
      retry: false, ...(fieldNames.length ? { fieldNames } : {}),
    }),
  );

  // ── 行为表索引（记录ID → 行为编码）—— 唯一用途：把「销售明细.交易类型」的关联解析成现货/预订 ──
  const loadBehaviorIndex = async () => {
    const fields = (schema.tables?.behavior?.fields) || {};
    const records = await readConfigTable({ gateway, tableKey: 'behavior' });
    const index = new Map();
    for (const record of records || []) {
      const code = textOf(record?.fields?.[fields.code]).trim();
      if (record?.record_id && code) index.set(String(record.record_id), code);
    }
    return index;
  };

  /** 交易类型单元格 → 编码（关联记录优先，回落显示文本；认不出 ⇒ ''，由纯函数丢弃该行）。 */
  const tradeTypeCodeOf = (cell, index) => {
    for (const id of linkedRecordIds(cell)) {
      const code = index.get(id);
      if (isSalesTradeType(code)) return code;
    }
    const byLabel = tradeTypeCodeFromLabel(textOf(cell));
    return isSalesTradeType(byLabel) ? byLabel : '';
  };

  const loadReplenish = async ({ requestId = '' } = {}) => {
    const startedAt = Date.now();
    const fields = salesFields();
    const filter = fill(config.filters.replenish, {
      stockField: fields.stockQuantity, dateField: fields.soldAt, days: config.window.replenishDays,
    });
    // 四路互相独立 ⇒ 并行读；产品 enrich 依赖销售/采购结果，放在后面。
    const salesFieldNames = [fields.product, fields.size, fields.stockQuantity, fields.soldAt, fields.tradeType].filter(Boolean);
    const pendingFieldNames = purchaseFields();
    const pendingReadFields = [pendingFieldNames.batchNo, pendingFieldNames.product, pendingFieldNames.size,
      pendingFieldNames.quantity, pendingFieldNames.arrivedQuantity].filter(Boolean);
    const batchFields = purchaseBatchFields();
    const batchReadFields = [batchFields.behavior].filter(Boolean);
    const [records, behaviorIndex, pendingRows, batches, supplierInfo] = await Promise.all([
      listByFilterWithRetry('salesDetail', filter, salesFieldNames),
      loadBehaviorIndex(),
      listAllWithRetry('purchaseRequest', pendingReadFields),
      listAllWithRetry('purchaseOrderBatch', batchReadFields),
      loadSupplierInfo(),
    ]);
    const batchById = new Map((batches || []).map((row) => [row.record_id, row]));
    const pendingRecords = (pendingRows || []).filter((row) => {
      const batchIds = linkedRecordIds(row?.fields?.[pendingFieldNames.batchNo]);
      // 老行没有批次关联时保留；有批次的必须排除「采购退货」批次。
      if (!batchIds.length) return true;
      return !batchIds.some((id) => {
        const batch = batchById.get(id);
        const behaviorIds = linkedRecordIds(batch?.fields?.[batchFields.behavior]);
        return behaviorIds.some((behaviorId) => behaviorIndex.get(behaviorId) === PURCHASE_BEHAVIORS.return);
      });
    });
    const inTransitRecords = (pendingRows || []).filter((row) => {
      const batchIds = linkedRecordIds(row?.fields?.[pendingFieldNames.batchNo]);
      return batchIds.some((id) => {
        const batch = batchById.get(id);
        const behaviorIds = linkedRecordIds(batch?.fields?.[batchFields.behavior]);
        return behaviorIds.some((behaviorId) => behaviorIndex.get(behaviorId) === PURCHASE_BEHAVIORS.order);
      });
    });
    const productIds = [
      ...(records || []).flatMap((record) => linkedRecordIds(record?.fields?.[fields.product])),
      ...(pendingRecords || []).flatMap((record) => linkedRecordIds(record?.fields?.[pendingFieldNames.product])),
    ];
    // 补货卡片要用「货号 / 颜色」—— 从「货品信息」按记录 ID 批量反查并**归一化**
    // （getBatch 的形状与列表接口不同：颜色是关联列无显示文本 ⇒ 由 enricher 解析颜色名）
    const products = await enricher.enrich([...new Set(productIds.filter(Boolean))]);
    const productsWithSupplier = new Map([...products].map(([id, dto]) => {
      const supplier = supplierInfo.get(String(dto?.supplierRecordId || ''));
      return [id, {
        ...dto,
        supplierName: supplier?.name || dto?.supplierName || '',
        supplierStock: supplier?.stock ?? null,
      }];
    }));
    const view = buildReplenishView({
      records, pendingRecords, inTransitRecords, products: productsWithSupplier, fields, productFields: productReadFields(), purchaseFields: pendingFieldNames,
      config, now: now(), tradeTypeCodeOf: (cell) => tradeTypeCodeOf(cell, behaviorIndex),
    });
    // ⭐ 2026-11-28：采购页「今日销售」tab = 同一套卡片逻辑，销售窗口收窄到今天（上海时区）。
    //   只影响补货销售来源；采购未到货没有销售日，不放进今日视图。
    const todayConfig = {
      ...config,
      window: { ...config.window, replenishDays: 1 },
    };
    const todayView = buildReplenishView({
      records, pendingRecords: [], inTransitRecords, products: productsWithSupplier, fields, productFields: productReadFields(), purchaseFields: pendingFieldNames,
      config: todayConfig, now: now(), tradeTypeCodeOf: (cell) => tradeTypeCodeOf(cell, behaviorIndex),
    });
    // ⭐ 只有**真的认不出贸易类型**的行才记 `trade_type_unknown`。
    if (view.tradeTypeUnknownRows > 0) {
      warn(config.events.tradeTypeUnknown, {
        request_id: requestId,
        skipped_rows: view.skippedRows,
        trade_type_unknown_rows: view.tradeTypeUnknownRows,
      });
    }
    info(config.events.replenishLoaded, {
      request_id: requestId,
      rows: (records || []).length,
      groups: view.stats.productCount,
      spot_sold: view.stats.spotSold,
      prepaid_pending: view.stats.prepaidPending,
      not_arrived: view.stats.notArrived,
      pending_rows: (pendingRecords || []).length,
      // 只报事实：跳过多少、其中"已报过货"多少（排查"补货怎么少了"用）
      skipped_rows: view.skippedRows,
      duration_ms: Date.now() - startedAt,
    });
    return { ok: true, ...view, todayView };
  };

  const loadNewProducts = async ({ requestId = '' } = {}) => {
    const startedAt = Date.now();
    const fields = productReadFields();
    const filter = fill(config.filters.newProducts, {
      dateField: fields.createdAt,
      // 7 个自然日（含今天）= 往前 6 天。
      days: Math.max(0, Number(config.window.newProductsDays || 1) - 1),
    });
    // 上新建议同样排除已下架货品（与补货建议同一份生命周期判据）。
    const records = filterActiveProductsFor(await listByFilterWithRetry('product', filter, productPurchaseFieldNames()), 'purchasePicker');
    const supplierInfo = await loadSupplierInfo();
    const view = buildNewProductsView({ records, fields, config, now: now() });
    for (const group of view.groups || []) {
      group.supplierStock = supplierInfo.get(String(group.supplierRecordId || ''))?.stock ?? null;
    }
    info(config.events.newProductsLoaded, {
      request_id: requestId,
      rows: (records || []).length,
      products: view.stats.productCount,
      duration_ms: Date.now() - startedAt,
    });
    return { ok: true, ...view };
  };

  /**
   * 扫码/手动补报：按货品 recordId 返回一张「手动添加」卡。
   * 只读一个货品；类别缺失/已下架/找不到 ⇒ 400 人话，不猜、不空卡。
   */
  const loadManualProduct = async ({ productRecordId = '', requestId = '' } = {}) => {
    const id = String(productRecordId || '').trim();
    if (!id) throw badRequest(config.texts.productMissing);
    const products = await enricher.enrich([id], { preferBatch: true });
    const dto = products.get(id);
    if (!dto) throw badRequest(config.texts.productMissing);
    if (dto.delisted) throw badRequest(config.texts.productDelisted);
    const category = String(dto.category || '').trim().toUpperCase();
    const sizeDef = config.sizes[category];
    if (!sizeDef) throw badRequest(config.texts.categoryMissing);
    const supplierInfo = await loadSupplierInfo();
    const supplier = supplierInfo.get(String(dto.supplierRecordId || ''));
    const allSizes = [...sizeDef.normal, ...sizeDef.special];
    const sizes = allSizes.map((size) => ({ size, spotSold: 0, prepaidSold: 0, notArrived: 0 }));
    info(config.events.manualProductLoaded, {
      request_id: requestId, product_record_id: id, category, sizes: allSizes.length,
    });
    return {
      ok: true,
      group: {
        ...dto,
        productRecordId: id,
        category,
        categoryMissing: false,
        supplierName: supplier?.name || dto.supplierName || '',
        supplierStock: supplier?.stock ?? null,
        manual: true,
        sizes,
        standardSizes: allSizes,
        stockMode: 'standard',
        prepaidTotal: 0,
        spotTotal: 0,
        notArrivedTotal: 0,
      },
    };
  };

  return {
    loadReplenish,
    loadNewProducts,
    loadManualProduct,
    // 只读暴露（排查 / 用例）
    _tradeTypeCodeOf: tradeTypeCodeOf,
    _loadBehaviorIndex: loadBehaviorIndex,
  };
};

module.exports = { createProcurementPageService };