'use strict';

/** 关键读直读飞书（2026-12-13）：库存判断不能用可能滞后的本地镜像。 */
const withFresh = async function withFresh(method, args) {
  const previous = this.mirrorBypass;
  this.mirrorBypass = true;
  try {
    return await this[method](...args);
  } finally {
    this.mirrorBypass = previous;
  }
};

const freshReadAccessors = Object.freeze({
  getFresh: Object.freeze({
    configurable: true,
    writable: true,
    value(tableKey, recordId, options = {}) { return withFresh.call(this, 'get', [tableKey, recordId, options]); },
  }),
  listAllFresh: Object.freeze({
    configurable: true,
    writable: true,
    value(tableKey, options = {}) { return withFresh.call(this, 'listAll', [tableKey, options]); },
  }),
  listByFilterFresh: Object.freeze({
    configurable: true,
    writable: true,
    value(tableKey, filter, options = {}) { return withFresh.call(this, 'listByFilter', [tableKey, filter, options]); },
  }),
});

module.exports = { freshReadAccessors };