'use strict';

/**
 * 销售单号本地缓存（2026-10-27 · 异步销售链路）。
 *
 * 目标：资金页/货品页**不再为了取号读整张销售主表**。
 *   · 内存里保存当天 {date, lastSeq}；
 *   · 第一次用/跨天：读一次当天号段（gateway.listByFilter）作为起点；
 *   · 之后本地递增，持久化到本地 JSON；
 *   · 真撞号时调用方用 `bump` 递增重试。
 * 单号格式仍是 `XSD-YYYYMMDD-NNNN`（上海时区），与既有 salesOrderNo 同源。
 */
const fs = require('node:fs');
const path = require('node:path');
const { shanghaiDateStamp } = require('./salesOrderNo');

const DEFAULT_FILE = path.join(__dirname, '..', '..', 'data', 'sales_order_no_cache.json');

const readCache = (file) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed.date === 'string' && Number.isInteger(parsed.lastSeq)) return parsed;
  } catch (error) { /* 不存在/损坏 ⇒ 按没有处理 */ }
  return null;
};

const writeCache = (file, value) => {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value), 'utf8');
  } catch (error) {
    // 持久化失败不能阻断取号；内存值仍可继续，重启时重新从表里初始化。
  }
};

const createSalesOrderNoCache = ({
  gateway, file = DEFAULT_FILE, now = () => Date.now(), verifyTaken = true,
  prefix = 'XSD', readExistingNos = null, isOrderNoTaken = null,
} = {}) => {
  const orderPrefix = String(prefix || 'XSD').trim().toUpperCase();
  if (!gateway) throw new Error('SalesOrderNoCache requires gateway');
  let state = readCache(file);
  // 本进程启动后是否已与表校准过（每个进程/每天一次；不是每单）。
  let calibrated = false;
  // 启动预热与第一次提交共用同一次校准，避免并发读两遍销售主表。
  let ensurePromise = null;

  const dayOf = (at) => shanghaiDateStamp(new Date(at));

  const initializeFromTable = async (dateStamp) => {
    const pattern = new RegExp(`^${orderPrefix}-\\d{8}-(\\d{4})$`);
    if (typeof readExistingNos === 'function') {
      const existing = await readExistingNos(dateStamp, orderPrefix);
      let max = 0;
      for (const raw of existing || []) {
        const text = String(raw || '').trim();
        if (!text.includes(`${orderPrefix}-${dateStamp}-`)) continue;
        const matched = pattern.exec(text);
        if (matched) max = Math.max(max, Number(matched[1]));
      }
      return max;
    }
    const field = gateway.table('salesEntry').fields.orderNo;
    const expression = `CurrentValue.[${field}].contains("${orderPrefix}-${dateStamp}")`;
    const records = typeof gateway.listByFilter === 'function'
      ? await gateway.listByFilter('salesEntry', expression)
      : await gateway.listAll('salesEntry');
    let max = 0;
    for (const record of records || []) {
      const raw = String(record?.fields?.[field] || '').trim();
      if (!raw.includes(`${orderPrefix}-${dateStamp}-`)) continue;
      const matched = pattern.exec(raw);
      if (matched) max = Math.max(max, Number(matched[1]));
    }
    return max;
  };

  const ensureDay = async () => {
    const date = dayOf(now());
    // 同一天 + 本进程已校准 ⇒ 直接用本地；否则读一次当天最大号（启动/跨天各一次）。
    if (state && state.date === date && calibrated) return state;
    if (!ensurePromise) {
      ensurePromise = (async () => {
        const lastSeq = await initializeFromTable(date);
        const localSeq = state && state.date === date ? Number(state.lastSeq) || 0 : 0;
        state = { date, lastSeq: Math.max(lastSeq, localSeq) };
        calibrated = true;
        writeCache(file, state);
        return state;
      })().finally(() => { ensurePromise = null; });
    }
    return ensurePromise;
  };

  const isTaken = async (orderNo) => {
    if (typeof isOrderNoTaken === 'function') return isOrderNoTaken(orderNo);
    const field = gateway.table('salesEntry').fields.orderNo;
    const expression = `CurrentValue.[${field}]="${orderNo}"`;
    const records = typeof gateway.listByFilter === 'function'
      ? await gateway.listByFilter('salesEntry', expression)
      : await gateway.listAll('salesEntry');
    return (records || []).some((record) => String(record?.fields?.[field] || '').trim() === orderNo);
  };

  const next = async () => {
    // ⭐ 2026-12-04：共享取号。每次先把文件里的最新序号并进来（别的入口 bump 过），
    //   再本地 +1；默认**不再每次查飞书**（verifyTaken=false 供共享取号用）。
    const disk = readCache(file);
    if (disk && (!state || disk.date !== state.date || disk.lastSeq > state.lastSeq)) {
      state = disk;
    }
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const current = await ensureDay();
      current.lastSeq += 1;
      writeCache(file, current);
      const orderNo = `${orderPrefix}-${current.date}-${String(current.lastSeq).padStart(4, '0')}`;
      if (!verifyTaken || !(await isTaken(orderNo))) {
        return { orderNo, sequence: current.lastSeq, date: current.date };
      }
    }
    throw new Error('当天销售单号已用尽，请检查销售主表单号');
  };

  /** 撞号后把本地序号推到这个值（至少比它大），下一次重新取号。 */
  const bump = (sequence) => {
    if (!state) state = { date: dayOf(now()), lastSeq: 0 };
    const value = Number(sequence);
    if (Number.isInteger(value) && value > state.lastSeq) {
      state.lastSeq = value;
      writeCache(file, state);
    }
  };

  /** 启动预热：只校准、不占号；与首次 next 共用同一次读表。 */
  const warmup = async () => {
    const current = await ensureDay();
    return { date: current.date, lastSeq: current.lastSeq };
  };

  return { next, bump, warmup, _state: () => state, file };
};

/**
 * 进程内共享取号器（按文件单例）：扫码销售、留存款抵扣都从这里取号。
 * 默认 verifyTaken=false —— 取号即预占；启动/跨天那次读表由 ensureDay 做。
 * 单测要隔离时请直接用 createSalesOrderNoCache({ file: 临时文件 })。
 */
const sharedByFile = new Map();
const getSharedSalesOrderNoCache = ({
  gateway, file = DEFAULT_FILE, now, prefix = 'XSD', readExistingNos = null, isOrderNoTaken = null,
} = {}) => {
  const orderPrefix = String(prefix || 'XSD').trim().toUpperCase();
  const key = `${orderPrefix}:${String(file)}`;
  if (!sharedByFile.has(key)) {
    sharedByFile.set(key, createSalesOrderNoCache({
      gateway, file, now, verifyTaken: false, prefix: orderPrefix, readExistingNos, isOrderNoTaken,
    }));
  }
  return sharedByFile.get(key);
};

module.exports = {
  createSalesOrderNoCache,
  getSharedSalesOrderNoCache,
  DEFAULT_FILE,
};
