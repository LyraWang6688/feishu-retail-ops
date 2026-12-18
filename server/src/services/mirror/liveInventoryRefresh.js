'use strict';

/**
 * 库存写入后，把 liveInventory 的公式/查找引用列（库存键 / recordID）补读到本地镜像。
 *
 * 背景（2026-12-18 手工调整 / 2026-12-15 验收）：
 *   · 飞书 create / batch_create 返回时，公式/查找引用列可能还没算出；
 *   · gateway 的写后回写只能写我们提交的语义字段，拿不到这些派生列；
 *   · record_added 的事件回读可能在公式算完前就跑了，镜像会存下缺列半条；
 *   · 标签/库存优先读镜像，按 recordID 筛选就会读不到这条库存。
 * 所以写成功后要逐条回读并等这两列齐全；没齐就报错，不能当成成功。
 * 只在 production 用真实镜像；测试不加载真实镜像（可注入 deps 验证）。
 */
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { textValue } = require('../v1BitableGateway');

const LIVE_MIRROR_RETRY_DELAYS_MS = [0, 300, 800, 1600, 3200];
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const refreshLiveInventoryMirror = async (gateway, results = [], deps = {}) => {
  if (process.env.NODE_ENV !== 'production') return;
  const liveIds = [...new Set((results || []).flatMap((row) => (
    Array.isArray(row?.liveRecordIds) ? row.liveRecordIds : []
  )).map((id) => String(id || '').trim()).filter(Boolean))];
  if (!liveIds.length) return;
  const fields = V1_BITABLE_SCHEMA.tables.liveInventory?.fields || {};
  if (!fields.stockKey || !fields.recordId) throw new Error('实时库存缺少库存键/recordID 字段映射');
  // 延迟 require：测试/无镜像路径不加载镜像模块。
  const getMirror = deps.getMirror || (() => require('../mirror').getMirror());
  const mirrorRefreshRecord = deps.mirrorRefreshRecord || require('../mirror/writeThrough').mirrorRefreshRecord;
  const sleep = deps.sleep || sleepMs;
  const retryDelays = Array.isArray(deps.retryDelaysMs) ? deps.retryDelaysMs : LIVE_MIRROR_RETRY_DELAYS_MS;
  const pending = new Set(liveIds);
  for (const delay of retryDelays) {
    if (delay) await sleep(delay);
    for (const id of [...pending]) {
      try {
        await mirrorRefreshRecord(gateway, 'liveInventory', id);
      } catch (_) { /* 下面按镜像内容判完整，不在这里吞掉后果 */ }
      const record = getMirror()?.get('liveInventory', id);
      const liveFields = record?.fields || {};
      if (String(textValue(liveFields[fields.stockKey])).trim()
        && String(textValue(liveFields[fields.recordId])).trim()) pending.delete(id);
    }
    if (!pending.size) return;
  }
  throw new Error(`实时库存镜像回读不完整：${pending.size} 条缺少库存键/recordID`);
};

module.exports = { refreshLiveInventoryMirror, LIVE_MIRROR_RETRY_DELAYS_MS };
