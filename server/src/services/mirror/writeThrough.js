'use strict';

/**
 * 写后回写：写库成功后，用**我们写入的值**更新镜像（不再回读飞书）。
 * 只在该表镜像**已有数据**时生效（否则会把半张表灌进来，让读切到不完整镜像）。
 */
const mirrorOf = (gateway, tableKey) => {
  // 只认**已加载**的镜像（哪怕 mirrorBypass=true，写后回写也必须生效）。
  // ⚠️ 不主动 getMirror()：测试/同步替身没有镜像，主动加载会把真实镜像灌进来，
  //    污染后续读（2026-12-14 实测：退货批量用例出现“已有库存流水不一致”）。
  const mirror = gateway.mirror;
  if (!mirror || typeof mirror.get !== 'function') return null;
  try { return mirror.count(tableKey) > 0 ? mirror : null; } catch (_) { return null; }
};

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
    // 2026-12-14：写后回写**不受 mirrorBypass 影响**（fresh 读会临时置 true）。
    const mirror = mirrorOf(gateway, tableKey);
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
    const mirror = mirrorOf(gateway, tableKey);
    if (!mirror) return false;
    return mirror.remove(tableKey, recordId);
  } catch (_) {
    return false;
  }
};

module.exports = { mirrorWriteThrough, mirrorRemove, physicalFieldsOf };