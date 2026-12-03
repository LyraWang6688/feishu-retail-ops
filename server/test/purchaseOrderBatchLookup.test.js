'use strict';

/**
 * ⭐ 2026-12-03（删除提速）：`findByBatchNo` 改为**按报货批次号过滤查询**。
 *   · 文本列可 filter（关联列不行，见 `bitableFilterFormula.js` 文件头实测）；
 *   · 过滤结果仍逐条精确比对（不是"包含"就命中）；
 *   · 过滤查询出错 ⇒ **回退整表读**（语义不变，只是慢）；
 *   · 过滤返回空 ⇒ 直接 null（不再回退）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { PurchaseOrderBatchService } = require('../src/services/purchaseOrderBatchService');

const batch = (recordId, no) => ({ record_id: recordId, fields: { '报货批次号': no } });

test('AC-PBF1 ⭐ 命中走 listByFilter（不再整表读），公式按文本列精确匹配', async () => {
  const calls = [];
  const gateway = {
    table: () => ({ fields: { batchNo: '报货批次号' } }),
    listByFilter: async (table, formula) => {
      calls.push({ op: 'listByFilter', table, formula });
      return [batch('b1', 'CGD-20261203-0001')];
    },
    listAll: async () => { calls.push({ op: 'listAll' }); return []; },
  };
  const hit = await new PurchaseOrderBatchService({ gateway }).findByBatchNo('CGD-20261203-0001');
  assert.equal(hit?.record_id, 'b1');
  assert.deepEqual(calls.map((c) => c.op), ['listByFilter'], '命中时不许再整表读');
  assert.match(calls[0].formula, /^CurrentValue\.\[报货批次号\]="CGD-20261203-0001"$/);
});

test('AC-PBF2 🔴 过滤结果里没有精确匹配 ⇒ null（不把 contains/别的行当成命中）', async () => {
  const gateway = {
    table: () => ({ fields: { batchNo: '报货批次号' } }),
    listByFilter: async () => [batch('b1', 'CGD-20261203-0001-X')],
    listAll: async () => { throw new Error('过滤返回空/不匹配时不应回退整表读'); },
  };
  assert.equal(await new PurchaseOrderBatchService({ gateway }).findByBatchNo('CGD-20261203-0001'), null);
});

test('AC-PBF3 ⭐ 过滤查询报错 ⇒ 回退整表读（语义不变，只是慢）', async () => {
  const calls = [];
  const gateway = {
    table: () => ({ fields: { batchNo: '报货批次号' } }),
    listByFilter: async () => { calls.push('filter'); throw new Error('InvalidFilter'); },
    listAll: async () => { calls.push('all'); return [batch('b2', 'CGD-20261203-0002')]; },
  };
  const hit = await new PurchaseOrderBatchService({ gateway }).findByBatchNo('CGD-20261203-0002');
  assert.equal(hit?.record_id, 'b2');
  assert.deepEqual(calls, ['filter', 'all'], '先试过滤，失败才整表读');
});
