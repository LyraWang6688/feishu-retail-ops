/** 补货自定义尺码：纯校验 + 聚焦，不持有状态、不改草稿。 */
export const sizesOfGroup = (group) => {
  if (Array.isArray(group?.standardSizes)) return group.standardSizes.map(String);
  if (Array.isArray(group?.sizes)) return group.sizes.map((row) => String(row?.size ?? row));
  return [...(group?.sizes?.normal || []), ...(group?.sizes?.special || [])].map(String);
};

const visibleStandardSizes = ({ bodies, tabs }) => {
  const standard = new Map();
  for (const tab of tabs) {
    for (const group of bodies?.[tab]?.groups || []) {
      const recordId = String(group?.productRecordId || '');
      if (recordId) standard.set(recordId, new Set(sizesOfGroup(group)));
    }
  }
  return standard;
};

/** 返回具体原因：invalid（格式）/ duplicate（与标准或自定义重复）。 */
export const customSizesValidation = ({ draft, bodies, tabs, store }) => {
  const standard = visibleStandardSizes({ bodies, tabs });
  for (const product of Object.values(draft.products || {})) {
    const recordId = String(product?.productRecordId || '');
    if (!standard.has(recordId)) continue;
    if (Object.entries(product.entries || {}).some(([size, quantity]) => Number(size) === 0 && Number(quantity) > 0)) {
      return { ok: false, reason: 'invalid' };
    }
  }
  for (const [recordId, sizes] of Object.entries(draft.customSizes || {})) {
    if (!standard.has(recordId)) continue;
    const seen = new Set();
    for (const size of sizes || []) {
      const text = String(size ?? '').trim();
      if (!text && !store.quantityOf(draft, recordId, text)) continue;
      if (!/^[1-9]\d*$/.test(text)) return { ok: false, reason: 'invalid' };
      // 自定义尺码只和自己的同类去重：标准尺码 / 库存不参与。
      if (seen.has(text)) return { ok: false, reason: 'duplicate' };
      seen.add(text);
    }
  }
  return { ok: true, reason: '' };
};

export const customSizesValid = (input) => customSizesValidation(input).ok;

export const customSizeErrorMessage = (input, config) => {
  const result = customSizesValidation(input);
  return result.ok ? '' : (result.reason === 'duplicate' ? config.texts.customSizeDuplicate : config.texts.customSizeInvalid);
};

/** 只保留当前可见货品的有效自定义尺码；失效/重复/格式错误的旧项在刷新时清掉。 */
export const pruneCustomSizes = ({ draft, bodies, tabs }) => {
  const standard = visibleStandardSizes({ bodies, tabs });
  const customSizes = { ...(draft.customSizes || {}) };
  let changed = false;
  for (const [recordId, sizes] of Object.entries(customSizes)) {
    if (!standard.has(recordId)) {
      delete customSizes[recordId];
      changed = true;
      continue;
    }
    const seen = new Set();
    const kept = (sizes || []).filter((size) => {
      const text = String(size ?? '').trim();
      if (!/^[1-9]\d*$/.test(text)) return false;
      if (seen.has(text)) return false;
      seen.add(text);
      return true;
    });
    if (kept.length !== (sizes || []).length) changed = true;
    if (kept.length) customSizes[recordId] = kept; else delete customSizes[recordId];
  }
  return changed ? { ...draft, customSizes } : draft;
};

export const customRowsError = ({ group, draft, recordId, rows, store }) => {
  const existing = new Set((store.customSizesOf(draft, recordId) || []).map(String));
  const seen = new Set();
  if (!Array.isArray(rows) || !rows.length) return 'required';
  for (const row of rows) {
    const size = String(row?.size ?? '').trim();
    const quantity = String(row?.quantity ?? '').trim();
    if (!/^[1-9]\d*$/.test(size) || !/^[1-9]\d*$/.test(quantity)) return 'invalid';
    // 只跟“自定义尺码”去重；标准尺码是否存在、有没有库存都不看。
    if (existing.has(size) || seen.has(size)) return 'duplicate';
    seen.add(size);
  }
  return '';
};


/** 2026-12-13：标准尺码不塞进 customSizes（否则和标准行重复渲染，删自定义还会误删标准行数量）。 */
export const addCustomSizesRespectingStandard = ({ draft, meta, rows, standardSizes, store }) => {
  let next = store.addCustomSizes(draft, meta, rows);
  const productRecordId = String(meta?.productRecordId || '');
  const standard = new Set((standardSizes || []).map(String));
  const current = next.customSizes?.[productRecordId] || [];
  const kept = current.filter((size) => !standard.has(String(size)));
  if (kept.length !== current.length) {
    next = { ...next, customSizes: { ...(next.customSizes || {}), [productRecordId]: kept } };
  }
  return next;
};
