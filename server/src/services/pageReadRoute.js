'use strict';
/** 页面只读结果：总预算 + last-good 一行接线（#1707 P0）。 */
const { getPageReadPolicy } = require('./pageReadPolicy');
const { withLastGood } = require('./queryResultCache');

const readPageResult = (key, load, options = {}) => {
  const policy = options.policy || getPageReadPolicy();
  return withLastGood({
    key, policy, now: options.now,
    load: () => policy.withTotal(key, load),
  });
};

module.exports = { readPageResult };