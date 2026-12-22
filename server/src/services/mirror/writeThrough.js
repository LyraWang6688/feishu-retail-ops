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
  if (mirror && typeof mirror.get === 'function') {
    try { return mirror.count(tableKey) > 0 ? mirror : null; } catch (_) { return null; }
  }
  // 生产：worker 的 gateway 可能还没读过表（mirror 未加载）⇒ 主动取已加载/加载镜像；
  //   否则批量建单的回写会再次被跳过（0004 复发）。测试环境不主动加载（避免污染替身）。
  if (process.env.NODE_ENV === 'production') {
    // eslint-disable-next-line global-require
    const loaded = require('../mirror').getMirror();
    if (!loaded || typeof loaded.get !== 'function') return null;
    try { return loaded.count(tableKey) > 0 ? loaded : null; } catch (_) { return null; }
  }
  return null;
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

const linkFieldNamesOf = (gateway, tableKey) => {
  const defs = gateway?.fieldCache?.get?.(tableKey);
  if (!Array.isArray(defs)) return null;
  return new Set(defs.filter((f) => f && (f.type === 18 || f.type === 21)).map((f) => f.field_name));
};

// 2026-12-15：写入用「['rec…']」，读镜像用「[{record_ids:['rec…']}]」；回写时必须转成读形状，
// 否则批量建单/更新后紧接着读镜像会「明细不属于此订单」。
const toMirrorReadShape = (fields, linkNames) => {
  if (!linkNames) return fields;
  const out = {};
  for (const [name, value] of Object.entries(fields)) {
    out[name] = linkNames.has(name) && Array.isArray(value) && value.every((v) => typeof v === 'string')
      ? value.map((id) => ({ record_ids: [id] })) : value;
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
    const linkNames = linkFieldNamesOf(gateway, tableKey);
    const written = toMirrorReadShape(physicalFieldsOf(gateway, tableKey, semanticValues), linkNames);
    const fields = { ...(existing?.fields || {}), ...written };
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

/**
 * 写后**回读刷新**（公式字段只能靠飞书算）：fresh 读一条，再 upsert 进镜像。
 * 用于销售收口后刷新主表「总金额」等公式列。
 */
const mirrorRefreshRecord = async (gateway, tableKey, recordId) => {
  const id = String(recordId || '').trim();
  if (!id) return false;
  // 测试环境跳过（替身的 client 行为不可控，避免真网络）。
  if (process.env.NODE_ENV !== 'production') return false;
  try {
    const mirror = mirrorOf(gateway, tableKey);
    if (!mirror) return false;
    const table = gateway.table(tableKey);
    if (!table?.tableId || !gateway.client?.bitable?.appTableRecord?.get) return false;
    // 直接用同一 client 读一条（不另建 gateway，避免测试替身打真网络）。
    // ⚠️ record_id 必须在 path；放 params 会被 SDK 校验拒绝（request miss record_id path argument），
    //    catch 吞成 false ⇒ 写后镜像刷新静默失败。
    const response = await gateway.client.bitable.appTableRecord.get({
      path: { app_token: gateway.schema.appToken, table_id: table.tableId, record_id: id },
    });
    const row = response?.data?.record;
    if (!row?.record_id) return false;
    mirror.upsert(tableKey, row);
    return true;
  } catch (_) {
    return false;
  }
};

module.exports = { mirrorWriteThrough, mirrorRemove, mirrorRefreshRecord, physicalFieldsOf };