'use strict';

/**
 * 网关的「本地镜像优先」读分支（从 v1BitableGateway.js 拆出，控文件行数）。
 *
 * 规则：镜像里有这张表的数据 ⇒ 读本地；没有/加载失败 ⇒ 返回 null，让网关回退飞书。
 * **不是开关**：这是安全网。
 */

const resolveMirror = (gateway, tableKey) => {
  if (gateway.mirror === null) return null;
  if (gateway.mirror === undefined) {
    let loaded = null;
    try {
      // eslint-disable-next-line global-require
      loaded = require('../mirror').getMirror();
    } catch (_) { loaded = null; }
    if (loaded) gateway.mirror = loaded;
  }
  if (!gateway.mirror || typeof gateway.mirror.count !== 'function') return null;
  try {
    return gateway.mirror.count(tableKey) > 0 ? gateway.mirror : null;
  } catch (_) {
    return null;
  }
};

/** listAll：镜像命中返回全量（尊重 maxRecords），否则 null。 */
const mirrorListAll = (gateway, tableKey, options = {}) => {
  const mirror = resolveMirror(gateway, tableKey);
  if (!mirror) return null;
  const rows = mirror.listAll(tableKey) || [];
  const maxRecords = Number.isInteger(options.maxRecords) && options.maxRecords > 0
    ? options.maxRecords : 0;
  return maxRecords > 0 ? rows.slice(0, maxRecords) : rows;
};

/** 单条：命中返回记录，否则 null（由网关回退飞书）。 */
const mirrorGet = (gateway, tableKey, recordId) => {
  const mirror = resolveMirror(gateway, tableKey);
  if (!mirror) return null;
  return mirror.get(tableKey, recordId) || null;
};

/** 批量：**全部命中**才返回（保持入参顺序），缺任何一条返回 null ⇒ 网关回退整批读。 */
const mirrorGetBatch = (gateway, tableKey, ids) => {
  const mirror = resolveMirror(gateway, tableKey);
  if (!mirror) return null;
  const wanted = Array.isArray(ids) ? ids : [];
  const rows = mirror.getBatch(tableKey, wanted);
  return rows.length === wanted.length ? rows : null;
};

module.exports = { resolveMirror, mirrorListAll, mirrorGet, mirrorGetBatch };