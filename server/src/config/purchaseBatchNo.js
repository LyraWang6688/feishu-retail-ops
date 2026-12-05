// 「报货批次号」的**格式**配置（业务负责人 2026-10-07 拍板：不再手填、后端代码生成）。
//
// 她的口径（逐字）：
//   「我们之前的**报货批次号是用手工填写的，后续要改为由后端代码来填写**」
//   「**就不会让用户自己填了，自动生成就可以了**」
// 补的格式样例：**`CGD-20261007-0003`**（前缀 `CGD-` + 上海日期 + 4 位补零序号，每天归零）。
//
// ⚠️ 为什么单独一个配置文件（AGENTS.md《底层工程原则》的「配置先行」）：
//   前缀 / 日期格式 / 位数 / 时区 —— **都是会改的口径**。
//   改的时候只动这里（或环境变量），**逻辑里一行都不写死 `CGD-`、也不写死日期格式**。

const { readString, readInt } = require('./envValue');

// 生成前缀（含分隔符）。默认 `CGD-`（她的样例）。
const PURCHASE_BATCH_NO_PREFIX_ENV_KEY = 'PURCHASE_BATCH_NO_PREFIX';
const DEFAULT_PURCHASE_BATCH_NO_PREFIX = 'CGD-';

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
  const prefix = readString(env, PURCHASE_BATCH_NO_PREFIX_ENV_KEY, DEFAULT_PURCHASE_BATCH_NO_PREFIX);
  if (!String(prefix || '').trim()) {
    throw new Error(`${PURCHASE_BATCH_NO_PREFIX_ENV_KEY} 不能是空串（它是报货批次号的开头，空串会拼出认不出的号）`);
  }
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
    prefix: String(prefix),
    dateFormat: String(dateFormat),
    digits: readInt(env, PURCHASE_BATCH_NO_DIGITS_ENV_KEY, DEFAULT_PURCHASE_BATCH_NO_DIGITS, { min: 1, max: 10 }),
    timeZone: readString(env, PURCHASE_BATCH_NO_TIMEZONE_ENV_KEY, DEFAULT_PURCHASE_BATCH_NO_TIMEZONE),
  });
};

module.exports = {
  PURCHASE_BATCH_NO_PREFIX_ENV_KEY,
  PURCHASE_BATCH_NO_DATE_FORMAT_ENV_KEY,
  PURCHASE_BATCH_NO_DIGITS_ENV_KEY,
  PURCHASE_BATCH_NO_TIMEZONE_ENV_KEY,
  DEFAULT_PURCHASE_BATCH_NO_PREFIX,
  DEFAULT_PURCHASE_BATCH_NO_DATE_FORMAT,
  DEFAULT_PURCHASE_BATCH_NO_DIGITS,
  DEFAULT_PURCHASE_BATCH_NO_TIMEZONE,
  escapeRegExp,
  formatBatchDate,
  resolvePurchaseBatchNoConfig,
};
