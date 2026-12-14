'use strict';

/**
 * 本地镜像的进程级入口（自动加载，无需开关）。
 *
 * 读路径规则（业务负责人 2026-12-13 定：不做开关，用现有方案）：
 *   · 该表镜像里有数据 ⇒ 读本地；
 *   · 镜像没数据 / 加载失败 ⇒ 自动回退直读飞书（这是安全网，不是开关）。
 */
const path = require('node:path');
const { createMirrorStore } = require('./mirrorStore');
const { MIRROR_TABLE_KEYS } = require('../../config/mirrorTables');
const { logWarn } = require('../../utils/logger');
const { createConfigReader, peekConfigTable, resetConfigReadState, readConfigTable } = require('./configRead');

let shared = null;
let configReader = null;
let failedAt = 0;
const RETRY_AFTER_MS = 30 * 1000;

const mirrorDir = () => String(process.env.MIRROR_DIR || '').trim()
  || path.join(__dirname, '../../../data/mirror');

const getMirror = (options = {}) => {
  if (shared && !options.reload) return shared;
  if (!options.reload && failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return null;
  try {
    const store = createMirrorStore({
      dir: options.dir || mirrorDir(),
      tables: options.tables || MIRROR_TABLE_KEYS,
      flushDelayMs: options.flushDelayMs,
    });
    store.load();
    shared = store;
    failedAt = 0;
    return store;
  } catch (error) {
    failedAt = Date.now();
    logWarn('mirror.load.failed', { error: error.message });
    return null;
  }
};

const resetMirror = () => { shared = null; configReader = null; failedAt = 0; };
const reader = () => { if (!configReader) configReader = createConfigReader(); return configReader; };

module.exports = {
  getMirror, resetMirror, mirrorDir,
  readTable: (tableKey, options) => reader().readTable(tableKey, options),
  refreshTable: (tableKey) => reader().refreshTable(tableKey),
  markStale: (tableKey) => reader().markStale(tableKey),
  peekTable: (tableKey, options) => peekConfigTable(tableKey, options),
  resetConfigReads: () => resetConfigReadState(),
  readConfigTable,
};