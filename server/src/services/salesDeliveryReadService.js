'use strict';

/**
 * 「销售 → 交割单」页的**只读数据服务**（2026-10-29 定稿）。
 *
 * 🔴 判断只看两张表：
 *   · 销售明细：`履约状态 != 已交付` ⇒ 货没交清；
 *   · 收款明细：`收款状态 == 未收款` ⇒ 钱没交清；
 *   · 按「销售单号」把两边对起来（销售主表只用于把两边统一到销售单号）。
 * 货品信息 / 颜色管理 / 尺码管理 / 收款方式管理只用于显示（货号/颜色/尺码/收款方式）。
 *
 * 返回形状兼容 `features/sales-delivery` 的纯函数：
 *   `{ methods, orders: [{ sales_entry_record_id, order_no, recorded_at, payable_amount, pending_amount, details, payments }] }`
 *
 * 🔴 只读：本文件没有任何写入方法，也不新增写库路径。
 */
const {textValue, personText} = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { TABLE_FIELD_KEYS, UNPAID_PAYMENT_STATUS, RETAINED_PAYMENT_STATUS, SALES_DETAIL_STOCK_FIELD } = require('../config/salesDeliveryPage');
const { createPaymentMethodsService } = require('./paymentMethodsService');
const { SCAN_WRITE } = require('../config/scanWrite');
const { resolveOrderReadRetryConfig, isRetriableOrderReadError } = require('../config/orderReadRetry');
const { CRITICAL_READ_RETRY } = require('../config/gatewayReadRetry');
const { dateRangeFormula } = require('./bitableFilterFormula');
const { logInfo, logWarn } = require('../utils/logger');
const { isDelistedRecord } = require('./productLifecycle');
const { PRODUCT_LIFECYCLE } = require('../config/productLifecycle');
const { AFTER_SALES_FULFILLMENT, AFTER_SALES_PAYMENT_STATUS } = require('../config/afterSalesStatus');

const richTextValue = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (item && typeof item === 'object') return textValue(item.text ?? item.text_arr ?? item);
      return textValue(item);
    }).join('');
  }
  if (value && typeof value === 'object' && Array.isArray(value.value)) return richTextValue(value.value);
  return textValue(value);
};

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const shanghaiDayKey = (date = new Date()) => new Date(date.getTime() + SHANGHAI_OFFSET_MS)
  .toISOString().slice(0, 10);

const createSalesDeliveryReadService = ({ gateway, paymentMethods, orderReadRetry, sleep } = {}) => {
  if (!gateway) throw new Error('SalesDeliveryReadService requires gateway');
  const retry = orderReadRetry || resolveOrderReadRetryConfig();
  // 销售查询是只读分析页：飞书 1254607 时给足退避；测试注入的 orderReadRetry 优先。
  const queryRetry = orderReadRetry || CRITICAL_READ_RETRY;
  const wait = sleep || ((ms) => (ms > 0 ? new Promise((resolve) => { setTimeout(resolve, ms); }) : Promise.resolve()));

  /** 只读：瞬时错误按既有判据重试；确定性错误/次数用完 ⇒ 抛原错。 */
  const listAllWithRetry = async (tableKey, options = {}, retryConfig = retry) => {
    const maxRetries = Math.max(0, Number(retryConfig?.maxRetries) || 0);
    const delayMs = Math.max(0, Number(retryConfig?.delayMs) || 0);
    for (let attempt = 0; ; attempt += 1) {
      const startedAt = Date.now();
      try {
        return await gateway.listAll(tableKey, { ...options, retry: false });
      } catch (error) {
        const left = maxRetries - attempt;
        if (!isRetriableOrderReadError(error) || left <= 0) throw error;
        const waitMs = retryConfig?.baseDelayMs != null
          ? Math.min(Math.round(retryConfig.baseDelayMs * (retryConfig.factor ** attempt)), retryConfig.maxDelayMs)
          : delayMs * (attempt + 1);
        logWarn('workbench.sales.orders.read_retry', {
          table_key: tableKey, reason: 'read_retry', operation: 'sales_delivery',
          attempt: attempt + 1, of: maxRetries + 1, delay_ms: waitMs,
          duration_ms: Date.now() - startedAt, error: error?.message,
        });
        await wait(waitMs);
      }
    }
  };

  /** 按日期过滤读；过滤不可用/失败时回退整表，保证结果正确。 */
  const listByFilterWithRetry = async (tableKey, filter, options = {}, retryConfig = retry) => {
    const maxRetries = Math.max(0, Number(retryConfig?.maxRetries) || 0);
    const delayMs = Math.max(0, Number(retryConfig?.delayMs) || 0);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await gateway.listByFilter(tableKey, filter, { ...options, retry: false });
      } catch (error) {
        const left = maxRetries - attempt;
        if (!isRetriableOrderReadError(error) || left <= 0) throw error;
        const waitMs = retryConfig?.baseDelayMs != null
          ? Math.min(Math.round(retryConfig.baseDelayMs * (retryConfig.factor ** attempt)), retryConfig.maxDelayMs)
          : delayMs * (attempt + 1);
        logWarn('workbench.sales.orders.read_retry', {
          table_key: tableKey, reason: 'read_retry', operation: 'sales_delivery_filter',
          attempt: attempt + 1, of: maxRetries + 1, delay_ms: waitMs, duration_ms: 0, error: error?.message,
        });
        await wait(waitMs);
      }
    }
  };

  const fieldOptions = (tableKey) => {
    const table = gateway.table?.(tableKey);
    const fields = table?.fields || {};
    const readOnly = table?.readOnlyFields || {};
    const names = (TABLE_FIELD_KEYS[tableKey] || [])
      .map((key) => fields[key] || readOnly[key]?.name)
      .filter(Boolean);
    return names.length ? { fieldNames: names } : {};
  };

  const listDeliveryData = async ({ query = false, from = '', to = '', today = '' } = {}) => {
    const startedAt = Date.now();
    const timings = {};
    const timed = async (key, run) => {
      const start = Date.now();
      const value = await run();
      timings[`${key}_ms`] = Date.now() - start;
      return value;
    };
    const salesEntryFields = gateway.table('salesEntry').fields;
    const detailFieldsForRefs = gateway.table('salesDetail').fields;
    const detailReadOnlyFields = gateway.table('salesDetail').readOnlyFields || {};
    const paymentFieldsForRefs = gateway.table('paymentRecord').fields;
    const paymentReadOnlyFields = gateway.table('paymentRecord').readOnlyFields || {};
    const productFieldsForRefs = gateway.table('product').fields;
    const todayKey = /^\d{4}-\d{2}-\d{2}$/.test(String(today || '').trim())
      ? String(today).trim() : shanghaiDayKey(new Date());
    const activeRetry = query ? queryRetry : retry;
    const rangeValid = query
      && /^\d{4}-\d{2}-\d{2}$/.test(String(from || '').trim())
      && /^\d{4}-\d{2}-\d{2}$/.test(String(to || '').trim())
      && String(from).trim() <= String(to).trim()
      && String(to).trim() <= todayKey;
    const readByDate = async (tableKey, filter, retryConfig = activeRetry) => {
      const options = fieldOptions(tableKey);
      if (!filter) return listAllWithRetry(tableKey, options, retryConfig);
      try {
        return await listByFilterWithRetry(tableKey, filter, options, retryConfig);
      } catch (error) {
        logWarn('workbench.sales.query.filter_fallback', {
          table_key: tableKey, filter, error: String(error?.message || error).slice(0, 200),
        });
        return listAllWithRetry(tableKey, options, retryConfig);
      }
    };
    const readPayments = async () => {
      if (!rangeValid) return listAllWithRetry('paymentRecord', fieldOptions('paymentRecord'), activeRetry);
      const receivedFilter = dateRangeFormula(paymentFieldsForRefs.receivedAt, from, to, todayKey);
      const pendingFilter = dateRangeFormula(paymentReadOnlyFields.createdTime?.name, from, to, todayKey);
      const [received, pending] = await Promise.all([
        readByDate('paymentRecord', receivedFilter),
        readByDate('paymentRecord', pendingFilter),
      ]);
      return [...new Map([...received, ...pending].map((row) => [row.record_id, row])).values()];
    };
    const methodsService = paymentMethods || createPaymentMethodsService(gateway);
    const [orders, details, payments, methodList] = await Promise.all([
      timed('sales_entry', () => (rangeValid
        ? readByDate('salesEntry', dateRangeFormula(salesEntryFields.recordedAt, from, to, todayKey))
        : listAllWithRetry('salesEntry', fieldOptions('salesEntry'), activeRetry))),
      timed('sales_detail', () => (rangeValid
        ? readByDate('salesDetail', dateRangeFormula(detailFieldsForRefs.soldAt, from, to, todayKey))
        : listAllWithRetry('salesDetail', fieldOptions('salesDetail'), activeRetry))),
      timed('payment_record', readPayments),
      timed('payment_method', () => methodsService.listWithVouchers()),
    ]);
    // ⭐ 2026-12-03：销售数量「已交付」按**交付日**统计（预订单交付后落在交付那天）。
    const deliveredDetailsRaw = query && rangeValid && detailFieldsForRefs.deliveredAt
      ? await timed('sales_detail_delivered', () => readByDate('salesDetail',
        dateRangeFormula(detailFieldsForRefs.deliveredAt, from, to, todayKey)))
      : [];
    const categoryTypeNameById = new Map();
    if (query && typeof gateway.listFields === 'function') {
      const productFieldMeta = await gateway.listFields('product');
      const categoryField = productFieldMeta.find((field) => field.field_name === productFieldsForRefs.category);
      for (const option of categoryField?.property?.options || []) {
        if (option?.id != null && option?.name != null) categoryTypeNameById.set(String(option.id), String(option.name));
      }
    }
    const idsOf = (records, fields, key) => [...new Set(records.flatMap((record) =>
      strictLinkedRecordIds(record.fields?.[fields[key]])))];
    // 只批量取被销售明细引用到的记录（不再整表拉 561 条货品）。
    const readReferenced = async (tableKey, ids) => {
      if (!ids.length) return [];
      if (typeof gateway.getBatch === 'function') {
        // Feishu batch_get rejects too many record_ids at once (observed 160 -> 400).
        const out = [];
        for (let offset = 0; offset < ids.length; offset += 100) {
          out.push(...await gateway.getBatch(tableKey, ids.slice(offset, offset + 100)));
        }
        return out;
      }
      const all = await listAllWithRetry(tableKey, fieldOptions(tableKey), activeRetry);
      const wanted = new Set(ids);
      return all.filter((row) => wanted.has(row.record_id));
    };
    // ⭐ 2026-12-03（业务负责人）：销售明细标签 =「录单日选单 → 主表关联的全部子行」。
    //   子行**不再按销售日/收付日二次筛**：换货新行、退款、后补收款都要出现在卡片上。
    //   ⚠️ 概览统计仍用上面按日期读到的 details / payments，口径不变。
    const orderReadOnlyFields = gateway.table('salesEntry').readOnlyFields || {};
    const linkedIdsOf = (fieldName) => [...new Set(orders.flatMap((order) =>
      strictLinkedRecordIds(order.fields?.[fieldName])))];
    const linkedDetailIds = linkedIdsOf(orderReadOnlyFields.salesDetails?.name);
    const linkedPaymentIds = linkedIdsOf(orderReadOnlyFields.paymentRecords?.name);
    const detailsById = new Map(details.map((row) => [row.record_id, row]));
    const paymentsById = new Map(payments.map((row) => [row.record_id, row]));
    const missingDetailIds = linkedDetailIds.filter((id) => !detailsById.has(id));
    const missingPaymentIds = linkedPaymentIds.filter((id) => !paymentsById.has(id));
    const [extraDetails, extraPayments] = await Promise.all([
      timed('sales_detail_linked', () => readReferenced('salesDetail', missingDetailIds)),
      timed('payment_record_linked', () => readReferenced('paymentRecord', missingPaymentIds)),
    ]);
    for (const row of extraDetails) detailsById.set(row.record_id, row);
    for (const row of extraPayments) paymentsById.set(row.record_id, row);
    const allDetailById = new Map(detailsById);
    for (const row of deliveredDetailsRaw) allDetailById.set(row.record_id, row);

    // ⭐ 2026-12-03：售后情况需要「退款/留存订单」的已退货明细；
    //   这些订单的录单日可能不在当前区间，必须按主表关联单独取。
    const orderByIdAll = new Map(orders.map((order) => [order.record_id, order]));
    const linkDetailIdsOfOrder = (order) => strictLinkedRecordIds(
      order.fields?.[orderReadOnlyFields.salesDetails?.name]);
    const deliveredOrderIds = [...new Set(deliveredDetailsRaw.flatMap((detail) =>
      strictLinkedRecordIds(detail.fields?.[detailFieldsForRefs.salesEntry])))];
    const afterSalesOrderIds = [...new Set(payments
      .filter((payment) => [AFTER_SALES_PAYMENT_STATUS.REFUNDED, AFTER_SALES_PAYMENT_STATUS.RETAINED]
        .includes(textValue(payment.fields?.[paymentFieldsForRefs.status])))
      .flatMap((payment) => strictLinkedRecordIds(payment.fields?.[paymentFieldsForRefs.salesEntry])))];
    const missingOrderIds = [...new Set([...deliveredOrderIds, ...afterSalesOrderIds])]
      .filter((id) => !orderByIdAll.has(id));
    const extraOrders = await timed('sales_entry_extra', () => readReferenced('salesEntry', missingOrderIds));
    for (const order of extraOrders) orderByIdAll.set(order.record_id, order);
    const afterSalesDetailIds = [...new Set(afterSalesOrderIds.flatMap((id) => {
      const order = orderByIdAll.get(id);
      return order ? linkDetailIdsOfOrder(order) : [];
    }))];
    const missingAfterSalesDetailIds = afterSalesDetailIds.filter((id) => !allDetailById.has(id));
    const extraAfterSalesDetails = await timed('sales_detail_after_sales',
      () => readReferenced('salesDetail', missingAfterSalesDetailIds));
    for (const detail of extraAfterSalesDetails) allDetailById.set(detail.record_id, detail);
    const afterSalesDetails = afterSalesDetailIds
      .map((id) => allDetailById.get(id)).filter(Boolean)
      .filter((detail) => textValue(detail.fields?.[detailFieldsForRefs.fulfillmentStatus])
        === AFTER_SALES_FULFILLMENT.RETURNED);
    const detailsForRefs = [...new Map([...detailsById.values(), ...deliveredDetailsRaw, ...afterSalesDetails]
      .map((row) => [row.record_id, row])).values()];
    const productIds = idsOf(detailsForRefs, detailFieldsForRefs, 'product');
    const sizeIds = idsOf(detailsForRefs, detailFieldsForRefs, 'size');
    const tradeTypeIds = idsOf(detailsForRefs, detailFieldsForRefs, 'tradeType');
    const [products, sizes, behaviors] = await Promise.all([
      timed('product', () => readReferenced('product', productIds)),
      timed('size', () => readReferenced('sizeManagement', sizeIds)),
      timed('behavior', () => readReferenced('behavior', tradeTypeIds)),
    ]);
    const colorIds = [...new Set(products.flatMap((row) => strictLinkedRecordIds(row.fields?.[productFieldsForRefs.color])))];
    const colors = await timed('color', () => readReferenced('color', colorIds));
    timings.total_ms = Date.now() - startedAt;
    logInfo('workbench.sales.delivery.read_timing', {
      ...timings,
      detail_count: details.length,
      product_count: products.length,
      color_count: colors.length,
      size_count: sizes.length,
    });

    const orderFields = gateway.table('salesEntry').fields;
    const detailFields = gateway.table('salesDetail').fields;
    const paymentFields = gateway.table('paymentRecord').fields;
    const productFields = gateway.table('product').fields;
    const colorFields = gateway.table('color').fields;
    const sizeFields = gateway.table('sizeManagement').fields;
    const behaviorFields = gateway.table('behavior').fields;
    const behaviorCodeById = new Map(behaviors.map((item) => [
      item.record_id, textValue(item.fields?.[behaviorFields.code]).trim(),
    ]));
    const behaviorNameById = new Map(behaviors.map((item) => [
      item.record_id, textValue(item.fields?.[behaviorFields.name]).trim(),
    ]));

    const orderNoById = new Map(orders
      .map((order) => [order.record_id, textValue(order.fields?.[orderFields.orderNo]).trim()])
      .filter(([, orderNo]) => orderNo !== ''));
    const recordedAtById = new Map(orders.map((order) => [order.record_id, order.fields?.[orderFields.recordedAt] ?? null]));
    // 业务负责人 2026-10-29：应付 = 销售主表.总金额；同一单号取第一条非空总金额。
    const totalField = orderReadOnlyFields.orderTotal?.name || orderFields.totalAmount;
    const totalAmountById = new Map(orders.map((order) => [order.record_id, order.fields?.[totalField] ?? null]));
    const accessoryAmountById = new Map(orders.map((order) => [order.record_id,
      Number(textValue(order.fields?.[orderFields.accessoryAmount])) || 0]));
    const giftById = new Map(orders.map((order) => [order.record_id, textValue(order.fields?.[orderFields.gift]).trim()]));
    // ⭐ 2026-11-25：订单卡第二行的「录单人 / 售后人」（人员列，多人用「、」连；空 ⇒ ''）。
    const senderById = new Map(orders.map((order) => [order.record_id, personText(order.fields?.[orderFields.sender])]));
    const afterSalesById = new Map(orders.map((order) => [order.record_id, personText(order.fields?.[orderFields.afterSalesBy])]));
    // ⭐ 2026-12-03：售后类型（多选）→ 去重后的字符串数组；卡片直接显示值（退货/换货/赔货）。
    const afterSalesTypeById = new Map([...orderByIdAll.values()].map((order) => {
      const cell = order.fields?.[orderFields.afterSalesType];
      const values = (Array.isArray(cell) ? cell : (cell == null ? [] : [cell]))
        .map((item) => textValue(item).trim())
        .filter(Boolean);
      return [order.record_id, [...new Set(values)]];
    }));
    const accessoryById = new Map(orders.map((order) => [order.record_id, textValue(order.fields?.[orderFields.accessory]).trim()]));
    const colorNameById = new Map(colors.map((item) => [item.record_id, textValue(item.fields?.[colorFields.name]).trim()]));
    const sizeValueById = new Map(sizes.map((item) => [item.record_id, textValue(item.fields?.[sizeFields.size]).trim()]));
    const methodRows = methodList?.ok ? methodList.items : [];
    const methodNameById = new Map(methodRows.map((item) => [item.recordId, item.name]));
    const productById = new Map(products.map((item) => [item.record_id, {
      number: richTextValue(item.fields?.[productFields.number]).trim(),
      productNo: textValue(item.fields?.[productFields.itemNo]).trim(),
      colorId: strictLinkedRecordIds(item.fields?.[productFields.color])[0] || '',
      delisted: isDelistedRecord(item),
      delistedLabel: isDelistedRecord(item) ? PRODUCT_LIFECYCLE.labels.delisted : '',
    }]));

    const detailRowOf = (detail) => {
      const productId = strictLinkedRecordIds(detail.fields?.[detailFields.product])[0] || '';
      const product = productById.get(productId);
      const sizeId = strictLinkedRecordIds(detail.fields?.[detailFields.size])[0] || '';
      const sizeText = sizeValueById.get(sizeId) || '';
      return {
        record_id: detail.record_id,
        product: product?.productNo || '',
        product_record_id: productId,
        ...(product?.delisted ? { delisted: true, delisted_label: product.delistedLabel || '' } : {}),
        color: product?.colorId ? (colorNameById.get(product.colorId) || '') : '',
        size: sizeText === '' ? null : (Number.isFinite(Number(sizeText)) ? Number(sizeText) : sizeText),
        fulfillment_status: textValue(detail.fields?.[detailFields.fulfillmentStatus]) || '',
        trade_type: behaviorCodeById.get(strictLinkedRecordIds(detail.fields?.[detailFields.tradeType])[0] || '') || '',
        trade_type_label: behaviorNameById.get(strictLinkedRecordIds(detail.fields?.[detailFields.tradeType])[0] || '') || '',
        stock_quantity: (() => {
          const stockField = detailFields.stockQuantity || SALES_DETAIL_STOCK_FIELD;
          const raw = textValue(detail.fields?.[stockField]).trim();
          return raw === '' || !Number.isFinite(Number(raw)) ? null : Number(raw);
        })(),
        ...(query ? {
          number: product?.number || '',
          actual_amount: Number(textValue(detail.fields?.[detailFields.actualAmount])) || 0,
          category_name: textValue(detail.fields?.[detailReadOnlyFields.categoryName?.name]).trim(),
          category_type: (() => {
            const rawId = textValue(detail.fields?.[detailReadOnlyFields.categoryType?.name]).trim();
            return categoryTypeNameById.get(rawId) || rawId;
          })(),
          sold_at: detail.fields?.[detailFields.soldAt] ?? null,
          delivered_at: detail.fields?.[detailFields.deliveredAt] ?? null,
        } : {}),
      };
    };

    const groups = new Map();
    if (query) {
      // 2026-11-18：销售查询的订单区块以**销售主表 record_id** 为唯一入口，
      // 明细 / 收款只取主表上的「销售明细 / 收款明细」关联，不再按销售单号合并、不再反向猜关联。
      for (const order of orders) {
        const detailIds = strictLinkedRecordIds(order.fields?.[orderReadOnlyFields.salesDetails?.name]);
        const paymentIds = strictLinkedRecordIds(order.fields?.[orderReadOnlyFields.paymentRecords?.name]);
        groups.set(order.record_id, {
          salesEntryRecordId: order.record_id,
          orderNo: orderNoById.get(order.record_id) || order.record_id,
          recordedAt: recordedAtById.get(order.record_id) ?? null,
          totalAmount: totalAmountById.get(order.record_id) ?? null,
          rawDetails: detailIds.map((id) => detailsById.get(id)).filter(Boolean),
          rawPayments: paymentIds.map((id) => paymentsById.get(id)).filter(Boolean),
        });
      }
    } else {
      // 交割单页保留既有口径：按「销售单号」合并；同一单号即使来自不同销售主表记录，也归成一组。
      const groupOf = (orderId) => {
        const orderNo = orderNoById.get(orderId) || orderId;
        if (!groups.has(orderNo)) groups.set(orderNo, { salesEntryRecordId: orderId, orderNo, recordedAt: recordedAtById.get(orderId) ?? null, totalAmount: totalAmountById.get(orderId) ?? null, rawDetails: [], rawPayments: [] });
        return groups.get(orderNo);
      };
      for (const detail of details) {
        const orderId = strictLinkedRecordIds(detail.fields?.[detailFields.salesEntry])[0] || '';
        if (orderId) groupOf(orderId).rawDetails.push(detail);
      }
      for (const payment of payments) {
        // 2026-12-03：抵扣后的原留存 S记录同时关联原单 + 新单 ⇒ 两张单都要能看到这笔钱。
        for (const orderId of strictLinkedRecordIds(payment.fields?.[paymentFields.salesEntry])) {
          if (orderId) groupOf(orderId).rawPayments.push(payment);
        }
      }
    }

    const result = [];
    for (const group of groups.values()) {
      const detailRows = group.rawDetails.map(detailRowOf);
      const paymentRows = group.rawPayments.map((payment) => ({
        record_id: payment.record_id,
        status: textValue(payment.fields?.[paymentFields.status]) || '',
        amount: Number(textValue(payment.fields?.[paymentFields.amount])) || 0,
        method: methodNameById.get(strictLinkedRecordIds(payment.fields?.[paymentFields.method])[0] || '') || '',
        ...(query ? {
          trade_direction: textValue(payment.fields?.[paymentFields.tradeDirection]) || '',
          received_at: payment.fields?.[paymentFields.receivedAt] ?? null,
        } : {}),
      }));
      // 业务负责人 2026-10-29：待付 = 同一销售单号下「收款状态 = 未收款」的收款金额合计。
      const pendingAmount = paymentRows
        .filter((payment) => payment.status === UNPAID_PAYMENT_STATUS)
        .reduce((total, payment) => total + payment.amount, 0);
      // 2026-12-03：已留存是客户放在我们这里的抵扣余额，不是待收；单独给页面展示。
      const retainedAmount = paymentRows
        .filter((payment) => payment.status === RETAINED_PAYMENT_STATUS)
        .reduce((total, payment) => total + payment.amount, 0);
      result.push({
        sales_entry_record_id: group.salesEntryRecordId,
        order_no: group.orderNo,
        recorded_at: group.recordedAt,
        details: detailRows,
        payments: paymentRows,
        payable_amount: group.totalAmount == null || group.totalAmount === '' ? null : Number(group.totalAmount),
        gift: giftById.get(group.salesEntryRecordId) || '',
        sender: senderById.get(group.salesEntryRecordId) || '',
        after_sales_by: afterSalesById.get(group.salesEntryRecordId) || '',
        after_sales_type: afterSalesTypeById.get(group.salesEntryRecordId) || [],
        accessory: accessoryById.get(group.salesEntryRecordId) || '',
        accessory_amount: accessoryAmountById.get(group.salesEntryRecordId) || 0,
        pending_amount: pendingAmount,
        retained_amount: retainedAmount,
      });
    }

    const allPayments = query ? payments.map((payment) => ({
      record_id: payment.record_id,
      status: textValue(payment.fields?.[paymentFields.status]) || '',
      amount: Number(textValue(payment.fields?.[paymentFields.amount])) || 0,
      method: methodNameById.get(strictLinkedRecordIds(payment.fields?.[paymentFields.method])[0] || '') || '',
      trade_direction: textValue(payment.fields?.[paymentFields.tradeDirection]) || '',
      received_at: payment.fields?.[paymentFields.receivedAt] ?? null,
      created_at: payment.fields?.[gateway.table('paymentRecord').readOnlyFields?.createdTime?.name] ?? null,
      receipt_id: textValue(payment.fields?.[paymentFields.receiptId]) || '',
      sales_entry_record_id: strictLinkedRecordIds(payment.fields?.[paymentFields.salesEntry])[0] || '',
    })) : [];
    // 销售数量仍按全部销售明细统计，不能因为「订单区块只显示主表关联」而漏掉未关联明细。
    const allDetails = query ? details.map((detail) => {
      const orderId = strictLinkedRecordIds(detail.fields?.[detailFields.salesEntry])[0] || '';
      return { ...detailRowOf(detail), recorded_at: recordedAtById.get(orderId) ?? null };
    }) : [];
    const detailWithOrderMeta = (detail) => {
      const orderId = strictLinkedRecordIds(detail.fields?.[detailFields.salesEntry])[0] || '';
      const order = orderByIdAll.get(orderId);
      const rawType = order?.fields?.[orderFields.afterSalesType];
      const orderAfterSalesType = [...new Set((Array.isArray(rawType) ? rawType : (rawType == null ? [] : [rawType]))
        .map((item) => textValue(item).trim()).filter(Boolean))];
      return {
        ...detailRowOf(detail),
        order_id: orderId,
        order_no: order ? textValue(order.fields?.[orderFields.orderNo]) : '',
        order_recorded_at: order ? (order.fields?.[orderFields.recordedAt] ?? null) : null,
        order_after_sales_type: orderAfterSalesType,
      };
    };
    const deliveredDetails = query ? deliveredDetailsRaw.map(detailWithOrderMeta) : [];
    const afterSalesDetailRows = query ? afterSalesDetails.map(detailWithOrderMeta) : [];
    return {
      methods: methodRows.map((item) => item.name),
      orders: result,
      ...(query ? {
        all_payments: allPayments, all_details: allDetails,
        delivered_details: deliveredDetails, after_sales_details: afterSalesDetailRows,
      } : {}),
    };
  };

  return { listDeliveryData, listAllWithRetry };
};

module.exports = { createSalesDeliveryReadService };
