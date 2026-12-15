/**
 * 采购验收页未提交草稿（localStorage）。
 *
 * 复用采购草稿的同一套思路：
 *   · 同账号 / 同批次 / 同供应商一份；
 *   · 每次改数量、金额、自定义尺码、勾选都自动保存；
 *   · 提交成功后才清空；
 *   · 只存浏览器本地，不写飞书表、不建批次、不扣库存。
 */
import { ACCEPTANCE_DRAFT } from '../../config/acceptanceDraft.js';

const storageKeyOf = ({ openId, batchNo, supplierRecordId }) => [
  ACCEPTANCE_DRAFT.storage.prefix,
  String(openId || ''),
  String(batchNo || ''),
  String(supplierRecordId || ''),
].join(':');

const safeStorage = (storage) => {
  try {
    return storage || globalThis.localStorage;
  } catch {
    return null;
  }
};

export const createAcceptanceDraftStore = ({
  openId, batchNo, supplierRecordId, storage, now = () => Date.now(),
} = {}) => {
  const target = safeStorage(storage);
  const key = storageKeyOf({ openId, batchNo, supplierRecordId });
  const maxAgeMs = ACCEPTANCE_DRAFT.maxAgeDays * 24 * 60 * 60 * 1000;

  const load = () => {
    if (!target || !openId || !batchNo) return null;
    try {
      const parsed = JSON.parse(target.getItem(key) || 'null');
      if (!parsed || parsed.version !== ACCEPTANCE_DRAFT.storage.version) return null;
      if (String(parsed.batchNo || '') !== String(batchNo || '')) return null;
      if (String(parsed.supplierRecordId || '') !== String(supplierRecordId || '')) return null;
      const savedAt = Date.parse(String(parsed.savedAt || ''));
      if (Number.isFinite(savedAt) && maxAgeMs > 0 && now() - savedAt > maxAgeMs) {
        target.removeItem(key);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  };

  const save = (snapshot) => {
    if (!target || !openId || !batchNo) return snapshot;
    try {
      target.setItem(key, JSON.stringify({
        ...snapshot,
        version: ACCEPTANCE_DRAFT.storage.version,
        batchNo,
        supplierRecordId,
        savedAt: new Date(now()).toISOString(),
      }));
    } catch {
      // localStorage 满 / 被禁用：不阻塞验收页
    }
    return snapshot;
  };

  const clear = () => {
    if (!target) return;
    try { target.removeItem(key); } catch { /* ignore */ }
  };

  return { load, save, clear, key };
};

/** 把页面当前状态收敛成一份可恢复快照（不包含提交后的服务端数据）。 */
export const acceptanceDraftSnapshot = ({ rows = [], checkedProducts, amount = '', expressFee = '', activeTab = 'accept' } = {}) => ({
  actuals: Object.fromEntries(rows
    .filter((row) => !row.custom)
    .map((row) => [row.productId + '|' + String(row.size ?? '').trim(), row.actual == null ? '' : String(row.actual)])),
  customRows: rows
    .filter((row) => row.custom)
    .map((row) => ({
      productId: String(row.productId || ''),
      size: String(row.size ?? '').trim(),
      actual: row.actual == null ? '' : String(row.actual),
    })),
  checkedProducts: [...(checkedProducts || [])],
  amount: String(amount || ''),
  expressFee: String(expressFee || ''),
  activeTab: activeTab === 'preview' ? 'preview' : 'accept',
});
