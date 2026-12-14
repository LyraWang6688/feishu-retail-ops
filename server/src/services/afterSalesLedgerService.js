'use strict';

/**
 * 售后流水写入服务。
 *
 * 一行 = 一次售后动作（一双原鞋）：退货带退款/留存 S 记录；换货带新明细 + 差价 S 记录。
 * 退货 / 换货完成时由异步 worker 调用；补录脚本也走这里。
 * 幂等键 = 请求ID；重复调用只回读已有行，不再创建。
 */
const { textValue } = require('./v1BitableGateway');
const { readConfigTable } = require('./mirror/configRead');
const { relation } = require('./v1ReferenceResolver');
const { personPatch } = require('./personFieldService');
const { equalsFormula } = require('./bitableFilterFormula');
const { AFTER_SALES_LEDGER } = require('../config/afterSalesLedger');

const REQUEST_ID_PATTERN = /^[0-9a-f-]{36}$/i;

const toEpoch = (value) => {
  if (value == null || value === '') throw new Error('售后流水缺少售后完成日');
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const ms = Date.parse(String(value));
  if (!Number.isFinite(ms)) throw new Error('售后流水的售后完成日不是合法时间');
  return ms;
};

const numberOrZero = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

class AfterSalesLedgerService {
  constructor({ gateway, now = () => Date.now(), behaviorIds = null } = {}) {
    if (!gateway) throw new Error('AfterSalesLedgerService requires gateway');
    this.gateway = gateway;
    this.now = now;
    this.injectedBehaviorIds = behaviorIds;
    this.behaviorCache = new Map();
  }

  get fields() { return this.gateway.table('afterSalesLedger').fields; }

  async behaviorIdOf(action) {
    const key = action === 'exchange' ? 'exchange' : 'return';
    if (this.behaviorCache.has(key)) return this.behaviorCache.get(key);
    if (this.injectedBehaviorIds) {
      const id = this.injectedBehaviorIds[key];
      if (!id) throw new Error(`售后流水缺少行为记录: ${key}`);
      this.behaviorCache.set(key, id);
      return id;
    }
    const code = key === 'exchange' ? AFTER_SALES_LEDGER.codes.exchange : AFTER_SALES_LEDGER.codes.return;
    const rows = await readConfigTable({ gateway: this.gateway, tableKey: 'behavior' });
    const behaviorFields = this.gateway.table('behavior').fields;
    const row = (rows || []).find((item) => String(textValue(item.fields?.[behaviorFields.code])).trim() === code);
    if (!row?.record_id) throw new Error(`售后流水缺少行为记录: ${code}`);
    this.behaviorCache.set(key, row.record_id);
    return row.record_id;
  }

  async findExisting(requestId) {
    const filter = equalsFormula(this.fields.requestId, requestId);
    if (!filter) return null;
    const rows = await this.gateway.listByFilter('afterSalesLedger', filter, {
      fieldNames: [this.fields.requestId], maxRecords: 1,
    });
    return (rows || [])[0] || null;
  }

  /** 幂等写入一行；已存在则返回已有 recordId。 */
  async record(input = {}) {
    const requestId = String(input.requestId || '').trim();
    if (!REQUEST_ID_PATTERN.test(requestId)) throw new Error('售后流水缺少合法请求ID');
    const action = input.action === 'exchange' ? 'exchange' : 'return';
    const salesEntryRecordId = String(input.salesEntryRecordId || '').trim();
    const originalDetailRecordId = String(input.originalDetailRecordId || '').trim();
    if (!salesEntryRecordId || !originalDetailRecordId) throw new Error('售后流水缺少原销售主表/原销售明细');
    const existing = await this.findExisting(requestId);
    if (existing) return { created: false, recordId: existing.record_id };

    const behaviorId = await this.behaviorIdOf(action);
    const fields = {
      requestId,
      afterSalesType: relation(behaviorId),
      completedAt: toEpoch(input.completedAt == null ? this.now() : input.completedAt),
      salesEntry: relation(salesEntryRecordId),
      originalDetail: relation(originalDetailRecordId),
      dataSource: input.dataSource || AFTER_SALES_LEDGER.dataSource.online,
    };
    if (input.moneyAction) fields.moneyAction = input.moneyAction;
    if (input.moneyRecordId) fields.moneyRecord = relation(input.moneyRecordId);
    if (input.newDetailRecordId) fields.newDetail = relation(input.newDetailRecordId);
    if (input.diffAmount != null) fields.diffAmount = numberOrZero(input.diffAmount);
    if (input.remark) fields.remark = String(input.remark).slice(0, 500);
    Object.assign(fields, personPatch({
      tableKey: 'afterSalesLedger', fieldKey: 'afterSalesBy', operatorOpenId: input.operatorOpenId,
    }));

    const created = await this.gateway.create('afterSalesLedger', fields, { correlation: input.correlation });
    return { created: true, recordId: created?.recordId || created?.record_id || '' };
  }

  /** 线上退货/换货 execute 的 result → 一行流水。 */
  async recordFromExecution({ payload = {}, result = {}, completedAt, dataSource, correlation } = {}) {
    const action = (result.action === 'exchange' || payload.action === 'exchange') ? 'exchange' : 'return';
    const money = result.money || null;
    const diff = numberOrZero(result.diffAmount);
    let moneyAction = '';
    let remark = '';
    if (action === 'return') {
      if (money?.kind === 'refund') moneyAction = AFTER_SALES_LEDGER.moneyAction.refund;
      else if (money?.kind === 'retained') moneyAction = AFTER_SALES_LEDGER.moneyAction.retained;
      else if (result.moneySkipped) remark = AFTER_SALES_LEDGER.texts.returnNoMoney;
    } else if (result.money?.retargeted || (diff !== 0 && !money)) {
      moneyAction = AFTER_SALES_LEDGER.moneyAction.unpaidRetarget;
    } else if (diff === 0) {
      moneyAction = AFTER_SALES_LEDGER.moneyAction.noDiff;
    } else if (money) {
      moneyAction = diff > 0 ? AFTER_SALES_LEDGER.moneyAction.collectDiff : AFTER_SALES_LEDGER.moneyAction.refundDiff;
    }
    return this.record({
      requestId: result.requestId || payload.requestId,
      action,
      completedAt: completedAt == null ? this.now() : completedAt,
      salesEntryRecordId: result.salesEntryRecordId || payload.salesEntryRecordId,
      originalDetailRecordId: result.detailRecordId || payload.detailRecordId,
      moneyAction,
      moneyRecordId: money?.payment_record_id || money?.recordId || '',
      newDetailRecordId: action === 'exchange' ? (result.newDetail?.record_id || '') : '',
      diffAmount: action === 'exchange' ? Math.abs(diff) : 0,
      operatorOpenId: payload.operatorOpenId,
      dataSource: dataSource || AFTER_SALES_LEDGER.dataSource.online,
      remark,
      correlation,
    });
  }

  /** 本地售后任务文件（补录）→ 一行流水。 */
  async recordFromTask(task = {}, { dataSource = AFTER_SALES_LEDGER.dataSource.backfill } = {}) {
    const result = task.result || {};
    const completedAt = task.completed_at || task.updated_at || task.created_at;
    const money = result.money || task.money || null;
    const diff = result.diffAmount != null ? result.diffAmount : task.prepared?.diff;
    return this.recordFromExecution({
      payload: task.payload || {},
      result: {
        ...result,
        requestId: result.requestId || task.request_id,
        diffAmount: diff,
        money,
        detailRecordId: result.detailRecordId || task.prepared?.detailRecordId || task.result?.detailRecordId,
        newDetail: result.newDetail || task.new_detail,
      },
      completedAt,
      dataSource,
    });
  }
}

const createAfterSalesLedgerService = (options = {}) => new AfterSalesLedgerService(options);

module.exports = { AfterSalesLedgerService, createAfterSalesLedgerService, toEpoch };