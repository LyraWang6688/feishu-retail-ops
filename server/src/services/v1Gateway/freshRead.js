'use strict';

/**
 * 关键读直读飞书（2026-12-13）：库存判断不能用可能滞后的本地镜像。
 *
 * 2026-12-21 修（并发污染）：不要再用共享实例字段 gateway.mirrorBypass 表示「这一趟要 fresh」。
 * 当时 withFresh 保存 previous/设 true/finally 恢复；3 路 Promise.all 并发时 previous 互相覆盖，
 * 最后结束的 finally 会把 true 留下 ⇒ 之后所有普通读都绕过本地镜像（1254607）。
 * 现在 fresh 只是**本次调用**的 options.bypassMirror=true（mirrorRead 认它），不写实例字段。
 */
const freshOptions = (options = {}) => ({ ...options, bypassMirror: true });

const freshReadAccessors = Object.freeze({
  getFresh: Object.freeze({
    configurable: true,
    writable: true,
    value(tableKey, recordId, options = {}) { return this.get(tableKey, recordId, freshOptions(options)); },
  }),
  listAllFresh: Object.freeze({
    configurable: true,
    writable: true,
    value(tableKey, options = {}) { return this.listAll(tableKey, freshOptions(options)); },
  }),
  listByFilterFresh: Object.freeze({
    configurable: true,
    writable: true,
    value(tableKey, filter, options = {}) { return this.listByFilter(tableKey, filter, freshOptions(options)); },
  }),
});

module.exports = { freshReadAccessors };
