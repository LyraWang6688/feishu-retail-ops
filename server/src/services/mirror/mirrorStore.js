'use strict';

/**
 * 本地镜像存储（文件 + 内存索引）。
 *
 * 为什么不用 SQLite：CI 跑 Node 20（`node:sqlite` 从 22.5 才有）。
 * 规模只有 MB 级 ⇒ 每张表一个 JSON 文件，进程内 Map 索引，变更后原子写盘。
 *
 * 只存「镜像字段登记」里的字段（`config/mirrorTables.js`），其余列丢弃。
 */
const fs = require('node:fs');
const path = require('node:path');
const { MIRROR_TABLE_KEYS } = require('../../config/mirrorTables');
const { logWarn, logInfo } = require('../../utils/logger');

const FILE_VERSION = 1;

const pickFields = (fields, allowed) => {
  const out = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(fields, key)) out[key] = fields[key];
  }
  return out;
};

const createMirrorStore = (options = {}) => {
  const dir = String(options.dir || '').trim();
  if (!dir) throw new Error('mirrorStore 需要 dir');
  const tables = Array.isArray(options.tables) && options.tables.length ? options.tables : MIRROR_TABLE_KEYS;
  const now = options.now || (() => Date.now());
  const flushDelayMs = Number.isFinite(Number(options.flushDelayMs)) ? Number(options.flushDelayMs) : 300;
  const log = options.logger || { warn: logWarn, info: logInfo };

  const data = new Map();      // table -> Map(id -> { fields, updated_at })
  const dirty = new Set();     // 待写盘的表
  let timer = null;
  let loaded = false;

  const tableFile = (tableKey) => path.join(dir, tableKey + '.json');

  const ensureTable = (tableKey) => {
    if (!tables.includes(tableKey)) return null;
    if (!data.has(tableKey)) data.set(tableKey, new Map());
    return data.get(tableKey);
  };

  const loadTable = (tableKey) => {
    const map = ensureTable(tableKey);
    if (!map) return;
    const file = tableFile(tableKey);
    if (!fs.existsSync(file)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rows = raw && raw.rows && typeof raw.rows === 'object' ? raw.rows : {};
      for (const [id, row] of Object.entries(rows)) {
        if (!id || !row || typeof row !== 'object') continue;
        map.set(id, { fields: row.fields || {}, updated_at: Number(row.updated_at) || 0 });
      }
    } catch (error) {
      log.warn('mirror.load.failed', { table_key: tableKey, error: error.message });
      data.set(tableKey, new Map());
    }
  };

  const load = () => {
    if (loaded) return store;
    fs.mkdirSync(dir, { recursive: true });
    for (const tableKey of tables) loadTable(tableKey);
    loaded = true;
    return store;
  };

  const writeTable = (tableKey) => {
    const map = data.get(tableKey);
    if (!map) return;
    const file = tableFile(tableKey);
    const tmp = file + '.tmp';
    const rows = {};
    for (const [id, row] of map.entries()) rows[id] = { fields: row.fields, updated_at: row.updated_at };
    fs.writeFileSync(tmp, JSON.stringify({ version: FILE_VERSION, table_key: tableKey, updated_at: now(), rows }));
    fs.renameSync(tmp, file);
  };

  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty.size) return;
    for (const tableKey of [...dirty]) {
      try {
        writeTable(tableKey);
        dirty.delete(tableKey);
      } catch (error) {
        log.warn('mirror.flush.failed', { table_key: tableKey, error: error.message });
      }
    }
  };

  const scheduleFlush = () => {
    if (flushDelayMs <= 0) { flush(); return; }
    if (timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, flushDelayMs);
    if (typeof timer.unref === 'function') timer.unref();
  };

  const upsert = (tableKey, record) => {
    const map = ensureTable(tableKey);
    if (!map) return false;
    const id = String(record?.record_id || record?.recordId || '').trim();
    if (!id) return false;
    // 存飞书原始 fields（键是**物理列名**）。不裁剪：读服务按原形状取值，
    //   镜像登记的字段清单用于文档/筛选类型，不参与存储裁剪（避免语义键↔列名映射出错）。
    map.set(id, { fields: record.fields && typeof record.fields === 'object' ? { ...record.fields } : {}, updated_at: now() });
    dirty.add(tableKey);
    scheduleFlush();
    return true;
  };

  const upsertMany = (tableKey, rows) => {
    let n = 0;
    for (const row of Array.isArray(rows) ? rows : []) if (upsert(tableKey, row)) n += 1;
    return n;
  };

  const remove = (tableKey, recordId) => {
    const map = ensureTable(tableKey);
    if (!map) return false;
    const removed = map.delete(String(recordId || ''));
    if (removed) { dirty.add(tableKey); scheduleFlush(); }
    return removed;
  };

  const toRow = (id, row) => ({ record_id: id, fields: row.fields });

  const get = (tableKey, recordId) => {
    const map = data.get(tableKey);
    if (!map) return null;
    const row = map.get(String(recordId || ''));
    return row ? toRow(String(recordId), row) : null;
  };

  const getBatch = (tableKey, ids) => {
    const out = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      const row = get(tableKey, id);
      if (row) out.push(row);
    }
    return out;
  };

  const listAll = (tableKey) => {
    const map = data.get(tableKey);
    if (!map) return null;
    return [...map.entries()].map(([id, row]) => toRow(id, row));
  };

  const count = (tableKey) => {
    const map = data.get(tableKey);
    return map ? map.size : 0;
  };

  const stats = () => ({
    tables: tables.length,
    rows: Object.fromEntries(tables.map((tableKey) => [tableKey, count(tableKey)])),
    dirty: [...dirty],
  });

  const dispose = () => { flush(); };

  const store = {
    dir, tables, load, flush, upsert, upsertMany, remove, get, getBatch, listAll, count, stats, dispose,
    get loaded() { return loaded; },
  };
  return store;
};

module.exports = { createMirrorStore, pickFields };