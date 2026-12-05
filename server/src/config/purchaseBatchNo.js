// 「报货批次号」的**格式**配置（2026-12-05 业务负责人定稿）：
//   `供应商名-YYYYMMDD-0001`，例如 `七匹狼吉祥鸟-20261205-0001`。
//   · 供应商名放最前，采购/退货共用；
//   · 全公司当天统一递增，每天归零；
//   · 不再兼容 `CGD-` / `BH-` 旧格式。
//
// ⚠️ 为什么单独一个配置文件（AGENTS.md《底层工程原则》的「配置先行」）：
//   日期格式 / 位数 / 时区 / 供应商名清洗 —— **都是会改的口径**。

const { readString, readInt } = require('./envValue');

// 供应商名最多保留多少字（太长会拖累批次号/文件名）。
const PURCHASE_BATCH_NO_SUPPLIER_MAX_ENV_KEY = 'PURCHASE_BATCH_NO_SUPPLIER_MAX';
const DEFAULT_PURCHASE_BATCH_NO_SUPPLIER_MAX = 16;
const DEFAULT_UNKNOWN_SUPPLIER = '未标注';

// 日期部分的格式。只认三个占位符：`YYYY` / `MM` / `DD`（顺序随便，分隔符随便）。
const PURCHASE_BATCH_NO_DATE_FORMAT_ENV_KEY = 'PURCHASE_BATCH_NO_DATE_FORMAT';
const DEFAULT_PURCHASE_BATCH_NO_DATE_FORMAT = 'YYYYMMDD';

// 序号位数（补零到几位）。她的样例是 4 位。
const PURCHASE_BATCH_NO_DIGITS_ENV_KEY = 'PURCHASE_BATCH_NO_DIGITS';
const DEFAULT_PURCHASE_BATCH_NO_DIGITS = 4;

// 用哪个时区判"今天"。上海（+8）—— 她按上海时间安排现场，跨天归零必须跟着上海。
const PURCHASE_BATCH_NO_TIMEZONE_ENV_KEY = 'PURCHASE_BATCH_NO_TIMEZONE';
const DEFAULT_PURCHASE_BATCH_NO_TIMEZONE = 'Asia/Shanghai';

const DATE_TOKENS = Object.freeze(['YYYY', 'MM', 'DD']);

/** 正则里要把前缀当**字面量**（`CGD-` 本身没有元字符，但换成别的就必须转义）。 */
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `{ YYYY, MM, DD }` —— 按给定时区取"那一天"。**不用本地时区**：
 * 服务器是 UTC，直接 `new Date().getMonth()` 会在 16:00 UTC 之后跨错天。
 */
const datePartsInTimeZone = (date, timeZone) => {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const parts = {};
  for (const part of formatter.formatToParts(date instanceof Date ? date : new Date(date))) {
    if (part.type && part.type !== 'literal') parts[part.type] = part.value;
  }
  return { YYYY: parts.year || '', MM: parts.month || '', DD: parts.day || '' };
};

/** 把日期格式串渲染成日期字符串；剩下没被替换的 `Y`/`M`/`D` 说明格式写错了 → 当场抛。 */
const formatBatchDate = (date, { dateFormat, timeZone }) => {
  const parts = datePartsInTimeZone(date, timeZone);
  const rendered = DATE_TOKENS.reduce(
    (text, token) => text.split(token).join(parts[token]),
    String(dateFormat),
  );
  if (/[YMD]/.test(rendered)) {
    throw new Error(
      `${PURCHASE_BATCH_NO_DATE_FORMAT_ENV_KEY} 里有认不出的日期占位符（只认 ${DATE_TOKENS.join(' / ')} 三个），`
      + `当前取值：${dateFormat}`,
    );
  }
  return rendered;
};

/**
 * 一次把整份配置读出来。**只读一次、集中在启动时**：写错要在服务起来的那一刻就吵，
 * 而不是等到她提交报单时才失败（那时没人看着日志）。
 */
const resolvePurchaseBatchNoConfig = (env = process.env) => {
  const dateFormat = readString(
    env, PURCHASE_BATCH_NO_DATE_FORMAT_ENV_KEY, DEFAULT_PURCHASE_BATCH_NO_DATE_FORMAT,
  );
  if (!String(dateFormat || '').includes('YYYY')) {
    throw new Error(`${PURCHASE_BATCH_NO_DATE_FORMAT_ENV_KEY} 必须含 YYYY（否则不同年份的号会撞在一起），当前取值：${dateFormat}`);
  }
  // 提前把格式烤一遍：写错的话**启动就抛**，不留到生成时。
  formatBatchDate(new Date(), {
    dateFormat,
    timeZone: readString(env, PURCHASE_BATCH_NO_TIMEZONE_ENV_KEY, DEFAULT_PURCHASE_BATCH_NO_TIMEZONE),
  });
  return Object.freeze({
    dateFormat: String(dateFormat),
    digits: readInt(env, PURCHASE_BATCH_NO_DIGITS_ENV_KEY, DEFAULT_PURCHASE_BATCH_NO_DIGITS, { min: 1, max: 10 }),
    timeZone: readString(env, PURCHASE_BATCH_NO_TIMEZONE_ENV_KEY, DEFAULT_PURCHASE_BATCH_NO_TIMEZONE),
    supplierMaxLength: readInt(env, PURCHASE_BATCH_NO_SUPPLIER_MAX_ENV_KEY, DEFAULT_PURCHASE_BATCH_NO_SUPPLIER_MAX, { min: 1, max: 40 }),
    unknownSupplier: DEFAULT_UNKNOWN_SUPPLIER,
  });
};

/**
 * 供应商名 → 批次号第一段：去掉文件名/URL 不友好字符与空白，限长；空值用「未标注」。
 * 保留中文/字母/数字；连字符保留（解析时按最后一个 `-日期-序号` 取供应商）。
 */
const sanitizeSupplierSegment = (value, settings = {}) => {
  const clean = String(value || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n\t]/g, '')
    .replace(/\s+/g, '')
    .replace(/^-+|-+$/g, '');
  const max = Number(settings.supplierMaxLength) || DEFAULT_PURCHASE_BATCH_NO_SUPPLIER_MAX;
  return clean.slice(0, max) || settings.unknownSupplier || DEFAULT_UNKNOWN_SUPPLIER;
};

module.exports = {
  PURCHASE_BATCH_NO_SUPPLIER_MAX_ENV_KEY,
  PURCHASE_BATCH_NO_DATE_FORMAT_ENV_KEY,
  PURCHASE_BATCH_NO_DIGITS_ENV_KEY,
  PURCHASE_BATCH_NO_TIMEZONE_ENV_KEY,
  DEFAULT_PURCHASE_BATCH_NO_SUPPLIER_MAX,
  DEFAULT_UNKNOWN_SUPPLIER,
  DEFAULT_PURCHASE_BATCH_NO_DATE_FORMAT,
  DEFAULT_PURCHASE_BATCH_NO_DIGITS,
  DEFAULT_PURCHASE_BATCH_NO_TIMEZONE,
  escapeRegExp,
  formatBatchDate,
  resolvePurchaseBatchNoConfig,
  sanitizeSupplierSegment,
};
