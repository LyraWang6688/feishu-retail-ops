'use strict';

/**
 * 写后回写：写库成功后，用**我们写入的值**更新镜像（不再回读飞书）。
 * 只在该表镜像**已有数据**时生效（否则会把半张表灌进来，让读切到不完整镜像）。
 */
const { resolveMirror } = require('../v1Gateway/mirrorRead');
const physicalFieldsOf = (gateway, tableKey, semanticValues) => {
  const fields = gateway?.table?.(tableKey)?.fields || {};
  const out = {};
  for (const [key, value] of Object.entries(semanticValues || {})) {
    const name = fields[key] || key;
    if (name) out[name] = value;
  }
  return out;
};

const mirrorWriteThrough = (gateway, tableKey, recordId, semanticValues) => {
  const id = String(recordId || '').trim();
  if (!id) return false;
  try {
    const mirror = resolveMirror(gateway, tableKey);
    if (!mirror) return false;
    const existing = mirror.get(tableKey, id);
    const fields = { ...(existing?.fields || {}), ...physicalFieldsOf(gateway, tableKey, semanticValues) };
    mirror.upsert(tableKey, { record_id: id, fields });
    return true;
  } catch (_) {
    return false;
  }
};

const mirrorRemove = (gateway, tableKey, recordId) => {
  try {
    const mirror = resolveMirror(gateway, tableKey);
    if (!mirror) return false;
    return mirror.remove(tableKey, recordId);
  } catch (_) {
    return false;
  }
};

module.exports = { mirrorWriteThrough, mirrorRemove, physicalFieldsOf };