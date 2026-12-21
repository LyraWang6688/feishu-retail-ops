'use strict';

/**
 * 网关的「本地镜像优先」读分支（从 v1BitableGateway.js 拆出，控文件行数）。
 *
 * 规则：镜像里有这张表的数据 ⇒ 读本地；没有/加载失败 ⇒ 返回 null，让网关回退飞书。
 * 生产环境：镜像表未就绪 ⇒ 明确报错（不回退飞书）；非镜像表照旧直读飞书。
 */
const { compileFilter, isMirrorFilterError } = require('../mirror/filter');
const { MIRROR_TABLE_KEYS, MIRROR_TEXTS } = require('../../config/mirrorTables');
const { logWarn } = require('../../utils/logger');

const MIRRORED = new Set(MIRROR_TABLE_KEYS);
// 生产：镜像表未就绪 ⇒ 明确报错（不回退飞书，业务负责人 2026-12-13 选 B）。
// 测试环境（NODE_ENV !== production）：返回 null 走飞书，便于单测不依赖真实镜像数据。
const isStrictReady = () => process.env.NODE_ENV === 'production';

class MirrorNotReadyError extends Error {
  constructor(tableKey, reason) {
    super(MIRROR_TEXTS.notReady.replace('{table}', tableKey).replace('{reason}', reason || ''));
    this.name = 'MirrorNotReadyError';
    this.tableKey = tableKey;
    this.mirrorNotReady = true;
    this.statusCode = 503;
  }
}

/**
 * 该表可用的镜像。
 * · **镜像表**：必须已就绪（有数据）；没就绪/加载失败 ⇒ 抛 MirrorNotReadyError（明确报错，不回退飞书）。
 * · **非镜像表**：返回 null ⇒ 调用方照旧直读飞书。
 */
const resolveMirror = (gateway, tableKey, options = {}) => {
  // 同步组件（全量/事件回读）用 `mirrorBypass` 显式绕过镜像、直读飞书。
  if (options?.bypassMirror === true) return null;
  if (gateway.mirrorBypass === true) return null;
  if (!MIRRORED.has(tableKey)) return null;
  if (gateway.mirror === null) {
    if (isStrictReady()) throw new MirrorNotReadyError(tableKey, 'mirror_disabled');
    return null;
  }
  if (gateway.mirror === undefined) {
    let loaded = null;
    try {
      // eslint-disable-next-line global-require
      loaded = require('../mirror').getMirror();
    } catch (_) { loaded = null; }
    if (loaded) gateway.mirror = loaded;
  }
  if (!gateway.mirror || typeof gateway.mirror.count !== 'function') {
    if (isStrictReady()) throw new MirrorNotReadyError(tableKey, 'not_loaded');
    return null;
  }
  let count = 0;
  try { count = gateway.mirror.count(tableKey); } catch (_) { count = 0; }
  if (!count) {
    if (isStrictReady()) throw new MirrorNotReadyError(tableKey, 'empty');
    return null;
  }
  return gateway.mirror;
};

/** listAll：镜像命中返回全量（尊重 maxRecords），否则 null。 */
const mirrorListAll = (gateway, tableKey, options = {}) => {
  const mirror = resolveMirror(gateway, tableKey, options);
  if (!mirror) return null;
  const rows = mirror.listAll(tableKey) || [];
  const maxRecords = Number.isInteger(options.maxRecords) && options.maxRecords > 0
    ? options.maxRecords : 0;
  return maxRecords > 0 ? rows.slice(0, maxRecords) : rows;
};

/** 单条：命中返回记录，否则 null（由网关回退飞书）。 */
const mirrorGet = (gateway, tableKey, recordId, options = {}) => {
  const mirror = resolveMirror(gateway, tableKey, options);
  if (!mirror) return undefined; // 非镜像表 ⇒ 调用方回退飞书
  return mirror.get(tableKey, recordId) || null; // 镜像表：缺这条 = 已删除，不再回退
};

/** 批量：**全部命中**才返回（保持入参顺序），缺任何一条返回 null ⇒ 网关回退整批读。 */
const mirrorGetBatch = (gateway, tableKey, ids, options = {}) => {
  const mirror = resolveMirror(gateway, tableKey, options);
  if (!mirror) return undefined; // 非镜像表 ⇒ 回退飞书
  return mirror.getBatch(tableKey, Array.isArray(ids) ? ids : []); // 镜像表：缺失即已删除，返回实际存在的
};

/** listByFilter：本地解析 + 筛选；不认识的公式返回 null ⇒ 网关回退飞书。 */
const mirrorListByFilter = (gateway, tableKey, filter, options = {}) => {
  const mirror = resolveMirror(gateway, tableKey, options);
  if (!mirror) return null;
  let predicate;
  try {
    predicate = compileFilter(filter);
  } catch (error) {
    if (!isMirrorFilterError(error)) throw error;
    logWarn('mirror.fallback', { table_key: tableKey, reason: 'filter_unparsed' });
    return null;
  }
  const matched = (mirror.listAll(tableKey) || []).filter((row) => {
    try { return predicate(row.fields || {}); } catch (_) { return false; }
  });
  const maxRecords = Number.isInteger(options.maxRecords) && options.maxRecords > 0
    ? options.maxRecords : 0;
  return maxRecords > 0 ? matched.slice(0, maxRecords) : matched;
};

module.exports = { resolveMirror, MirrorNotReadyError, mirrorListAll, mirrorGet, mirrorGetBatch, mirrorListByFilter };
