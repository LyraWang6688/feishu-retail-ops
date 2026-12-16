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
  // 每条记录的「本地改动版本」：只在内存里（重启从 0 开始）。
  // 异步回读 / 全量快照拿到数据后先比版本：变了 ⇒ 等待期间本地已有更新的
  // 写入（写后回写、事件、删除），这次旧结果就不能落盘。
  const revisions = new Map(); // table -> Map(id -> number)
  const dirty = new Set();     // 待写盘的表
  let timer = null;
  let loaded = false;

  const tableFile = (tableKey) => path.join(dir, tableKey + '.json');

  const ensureTable = (tableKey) => {
    if (!tables.includes(tableKey)) return null;
    if (!data.has(tableKey)) data.set(tableKey, new Map());
    return data.get(tableKey);
  };

  const revisionMapOf = (tableKey) => {
    if (!revisions.has(tableKey)) revisions.set(tableKey, new Map());
    return revisions.get(tableKey);
  };
  const revisionOf = (tableKey, recordId) => revisionMapOf(tableKey).get(String(recordId || '')) || 0;
  const bumpRevision = (tableKey, recordId) => {
    const rev = revisionMapOf(tableKey);
    const id = String(recordId || '');
    const next = (rev.get(id) || 0) + 1;
    rev.set(id, next);
    return next;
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
    bumpRevision(tableKey, id);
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
    if (removed) { bumpRevision(tableKey, String(recordId || '')); dirty.add(tableKey); scheduleFlush(); }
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

  /** 当前本地各行（仅内存版本号）的快照；同步对账开始前取一份。 */
  const snapshotRevisions = (tableKey) => {
    const rev = revisionMapOf(tableKey);
    const map = data.get(tableKey) || new Map();
    const out = {};
    for (const id of map.keys()) out[id] = 0;
    // 也带上已经删掉的 id 的版本：它若又出现在飞书全量里，要能区分「这一轮没动过」
    // 与「读取期间本地刚删过」——前者允许重新补回，后者本轮跳过。
    for (const [id, n] of rev.entries()) out[id] = n || 0;
    return out;
  };

  /**
   * 全量对账：以飞书这次返回的 rows 为准，补齐 / 更新 / 删除本地。
   * beforeRevs 是 listAll **之前**取的本行快照；任何一行的版本在读取期间变过
   * ⇒ 这一行本轮跳过（不拿旧快照覆盖更新的本地值，也不当成残留删掉）。
   */
  const reconcile = (tableKey, rows, beforeRevs = {}) => {
    const map = ensureTable(tableKey);
    if (!map) return { added: 0, updated: 0, removed: 0, skipped: 0 };
    const stats = { added: 0, updated: 0, removed: 0, skipped: 0 };
    const remoteIds = new Set();
    for (const record of Array.isArray(rows) ? rows : []) {
      const id = String(record?.record_id || record?.recordId || '').trim();
      if (!id) continue;
      remoteIds.add(id);
      if (revisionOf(tableKey, id) !== (Number(beforeRevs[id]) || 0)) { stats.skipped += 1; continue; }
      const existed = map.has(id);
      if (!upsert(tableKey, record)) continue;
      if (existed) stats.updated += 1; else stats.added += 1;
    }
    for (const [id, beforeRaw] of Object.entries(beforeRevs || {})) {
      if (remoteIds.has(id)) continue;
      if (revisionOf(tableKey, id) !== (Number(beforeRaw) || 0)) { stats.skipped += 1; continue; }
      if (remove(tableKey, id)) stats.removed += 1;
    }
    return stats;
  };

  const stats = () => ({
    tables: tables.length,
    rows: Object.fromEntries(tables.map((tableKey) => [tableKey, count(tableKey)])),
    dirty: [...dirty],
  });

  const dispose = () => { flush(); };

  const store = {
    dir, tables, load, flush, upsert, upsertMany, remove, get, getBatch, listAll, count, stats, dispose,
    revisionOf, snapshotRevisions, reconcile,
    get loaded() { return loaded; },
  };
  return store;
};

module.exports = { createMirrorStore, pickFields };
