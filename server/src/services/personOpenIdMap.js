'use strict';

/**
 * 登录 open_id ⇄ 花名册 open_id 映射（2026-12-13）。
 *
 * 背景：数据应用（另一租户）读花名册得到的 open_id 与生产应用登录的 open_id 不同名空间。
 * 人员字段必须用「写表那个应用」的 open_id，否则 UserFieldConvFail。
 * 这里记录 登录 id → 花名册 id；写人员字段前统一翻译。
 */
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '../../data/person_openid_map.json');
let cache = null;
const load = () => {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { cache = {}; }
  if (!cache || typeof cache !== 'object') cache = {};
  return cache;
};
const persist = () => {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache));
    fs.renameSync(tmp, FILE);
  } catch (_) { /* 写盘失败不影响内存映射 */ }
};
const remember = (loginOpenId, staffOpenId) => {
  const from = String(loginOpenId || '').trim();
  const to = String(staffOpenId || '').trim();
  if (!from || !to || from === to) return false;
  const data = load();
  if (data[from] === to) return false;
  data[from] = to;
  persist();
  return true;
};
/**
 * 只有「当前写表应用 = 数据应用」时才翻译。
 * 切回生产应用后，生产应用自己的 open_id 原样使用（再翻成数据应用 id 会 UserFieldConvFail）。
 */
const currentAppSource = () => {
  try {
    // eslint-disable-next-line global-require
    return require('./feishuAppRouter').getSharedAppRouter().currentSource();
  } catch (_) {
    return 'data'; // 拿不到路由器（单测 / 早期启动）⇒ 保持现状（数据应用优先）
  }
};

const resolve = (openId) => {
  const id = String(openId || '').trim();
  if (!id) return id;
  if (currentAppSource() !== 'data') return id;
  return load()[id] || id;
};
module.exports = { remember, resolve, FILE };