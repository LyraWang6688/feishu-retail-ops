'use strict';

/**
 * 商品可售快照（只读物化）。
 *
 * 口径（业务负责人 2026-12-29 定稿）：
 *   - 只收「当季 = 是」且「下架 = false（镜像未勾选时为 null，也算未下架）」的货品；
 *   - 字段固定：product_id / 货号 / 编号 / 品类 / 类别 / 颜色 / 单价 /
 *     主推人群 / 主推场景 / 核心卖点 / 库存说明 / 快照更新时间；
 *   - 库存说明直接取「货品信息.库存情况」公式输出（尺码×数量，门盒+样品合并计数），
 *     空串统一转成「无库存」；
 *   - 不写飞书、不新建飞书表；只从本地镜像 product.json 生成。
 */
const fs = require('node:fs');
const path = require('node:path');

function textOf(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => textOf(item))
      .filter((text) => text !== '')
      .join('');
  }
  if (typeof value === 'object') {
    if (typeof value.text === 'string' && value.text !== '') return value.text;
    if (Array.isArray(value.text_arr) && value.text_arr.length) return value.text_arr.join(',');
    if (typeof value.name === 'string') return value.name;
    if (typeof value.en_name === 'string') return value.en_name;
  }
  return '';
}

function listOf(value) {
  const out = [];
  const add = (text) => {
    const trimmed = String(text || '').trim();
    if (trimmed) out.push(trimmed);
  };
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item && typeof item === 'object' && Array.isArray(item.text_arr)) {
        for (const tag of item.text_arr) add(tag);
      } else if (item && typeof item === 'object' && typeof item.text === 'string') {
        for (const tag of item.text.replace(/，/g, ',').split(',')) add(tag);
      } else if (typeof item === 'string') {
        for (const tag of item.replace(/，/g, ',').split(',')) add(tag);
      }
    }
    return [...new Set(out)];
  }
  if (typeof value === 'string') {
    for (const tag of value.replace(/，/g, ',').split(',')) add(tag);
  }
  return [...new Set(out)];
}

function parsePrice(value) {
  const text = textOf(value).replace(/[¥￥,\s]/g, '');
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/** '38×1｜39×2' -> Map { '38' => 1, '39' => 2 }；无库存 -> 空 Map */
function parseStockMap(description) {
  const map = new Map();
  const text = String(description || '').trim();
  if (!text || text === '无库存') return map;
  for (const part of text.split(/[｜|;；,，\s]+/)) {
    const m = part.match(/^(\d{2,3})\s*[×xX*]\s*(\d+)$/);
    if (!m) continue;
    const size = String(Number(m[1]));
    const count = Number(m[2]);
    if (Number.isFinite(count) && count > 0) {
      map.set(size, (map.get(size) || 0) + count);
    }
  }
  return map;
}

function toShanghaiIso(value) {
  let ms;
  if (value instanceof Date) ms = value.getTime();
  else if (typeof value === 'number') ms = value;
  else if (typeof value === 'string' && value.trim()) {
    const raw = value.trim();
    ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : raw.replace(' ', 'T') + '+08:00');
  } else ms = NaN;
  if (!Number.isFinite(ms)) ms = Date.now();
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19) + '+08:00';
}

function buildSellableSnapshot(rawMirror, options = {}) {
  if (!rawMirror || typeof rawMirror !== 'object' || !rawMirror.rows) {
    throw new Error('货品镜像格式错误：缺少 rows');
  }
  const entries = Array.isArray(rawMirror.rows)
    ? rawMirror.rows.map((row, index) => [row && (row.record_id || row.recordID || row.id) || String(index), row])
    : Object.entries(rawMirror.rows);
  const sourceUpdatedAt = toShanghaiIso(rawMirror.updated_at || options.now || Date.now());
  const items = [];
  const stats = {
    totalProducts: entries.length,
    seasonCount: 0,
    delistedCount: 0,
    sellable: 0,
    male: 0,
    female: 0,
    other: 0,
    missingPrice: 0,
    missingCategory: 0,
    noStock: 0,
  };
  for (const [recordId, row] of entries) {
    const fields = (row && row.fields) || row || {};
    const season = textOf(fields['当季']).trim();
    if (season === '是') stats.seasonCount += 1;
    // 飞书复选框未勾选在镜像里可能是 null / false；只有 true 才是已下架。
    const delisted = fields['下架'] === true;
    if (delisted) stats.delistedCount += 1;
    if (season !== '是' || delisted) continue;
    const price = parsePrice(fields['单价']);
    const category = textOf(fields['品类']).trim();
    const stock = textOf(fields['库存情况']).trim() || '无库存';
    const product = {
      product_id: recordId,
      货号: textOf(fields['货号']).trim(),
      编号: textOf(fields['编号']).trim(),
      品类: category,
      类别: textOf(fields['类别']).trim(),
      颜色: textOf(fields['颜色']).trim(),
      单价: price,
      主推人群: listOf(fields['主推人群']),
      主推场景: listOf(fields['主推场景']),
      核心卖点: listOf(fields['核心卖点']),
      库存说明: stock,
      快照更新时间: sourceUpdatedAt,
    };
    items.push(product);
    stats.sellable += 1;
    if (product.类别 === '男') stats.male += 1;
    else if (product.类别 === '女') stats.female += 1;
    else stats.other += 1;
    if (price === null) stats.missingPrice += 1;
    if (!category) stats.missingCategory += 1;
    if (stock === '无库存') stats.noStock += 1;
  }
  return {
    items,
    sourceUpdatedAt,
    snapshotUpdatedAt: sourceUpdatedAt,
    mirrorUpdatedAtMs: Number(rawMirror.updated_at) || null,
    generatedAt: new Date().toISOString(),
    stats,
  };
}

function writeSnapshotFile(dataDir, snapshot) {
  fs.mkdirSync(dataDir, { recursive: true });
  const target = path.join(dataDir, 'productSnapshot.json');
  const tmp = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({
    generatedAt: snapshot.generatedAt,
    sourceUpdatedAt: snapshot.sourceUpdatedAt,
    snapshotUpdatedAt: snapshot.snapshotUpdatedAt,
    stats: snapshot.stats,
    items: snapshot.items,
  }));
  fs.renameSync(tmp, target);
  return target;
}

/**
 * 从本地镜像读取商品；镜像文件 mtime 变化时重建快照（直播中不查飞书）。
 */
function createSnapshotLoader(options) {
  const mirrorFile = path.join(options.mirrorDir, 'product.json');
  const dataDir = options.dataDir;
  const shouldWrite = options.write !== false;
  let cached = null;
  let cachedMtime = null;
  function load(force) {
    let stat;
    try {
      stat = fs.statSync(mirrorFile);
    } catch (err) {
      if (cached) return cached.payload;
      throw new Error('找不到商品镜像文件：' + mirrorFile);
    }
    if (cached && !force && stat.mtimeMs === cachedMtime) return cached.payload;
    const raw = JSON.parse(fs.readFileSync(mirrorFile, 'utf8'));
    const payload = buildSellableSnapshot(raw);
    if (shouldWrite) writeSnapshotFile(dataDir, payload);
    cached = { payload };
    cachedMtime = stat.mtimeMs;
    return payload;
  }
  return {
    mirrorFile,
    get() {
      return load(false);
    },
    reload() {
      return load(true);
    },
  };
}

module.exports = {
  textOf,
  listOf,
  parsePrice,
  parseStockMap,
  toShanghaiIso,
  buildSellableSnapshot,
  writeSnapshotFile,
  createSnapshotLoader,
};
