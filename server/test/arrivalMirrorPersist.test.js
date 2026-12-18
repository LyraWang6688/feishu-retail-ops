'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// 真跑 arrival.confirmArrivalLocked；只把镜像回读 spy 成『立即回读后仍 pending』（不抛错）。
const refreshModule = require('../src/services/mirror/liveInventoryRefresh');
const originalRefresh = refreshModule.refreshLiveInventoryMirror;
const calls = [];
const events = [];
refreshModule.refreshLiveInventoryMirror = async (_gateway, results) => {
  events.push('refresh');
  calls.push(results);
  return { doneIds: [], pendingIds: results.flatMap((r) => r.liveRecordIds || []) };
};
const arrival = require('../src/services/purchase/arrival');

test('验收写成功：先落 inventory_applied（含 liveRecordIds）再回读；回读 pending 不判失败，重试仍会补刷', async (t) => {
  t.after(() => { refreshModule.refreshLiveInventoryMirror = originalRefresh; });
  calls.length = 0; events.length = 0;
  const taskId = 'arrival_task_acceptance_mirror';
  let stored = {
    task_id: taskId, status: 'posting',
    draft: {
      batch_no: 'CGD-TEST-0001', batch_record_id: 'rec_batch',
      actual_quantity: 2, actual_amount: 100, difference_analysis: '',
      sample_choices: {},
      actual: [
        { product_record_id: 'prod_1', size: 40, quantity: 1, item_no: 'X1', color: '黑' },
        { product_record_id: 'prod_1', size: 41, quantity: 1, item_no: 'X1', color: '黑' },
      ],
    },
  };
  const store = {
    async get() { return stored; },
    async update(id, patchOrFn) {
      events.push('store.update');
      const patch = typeof patchOrFn === 'function' ? patchOrFn(stored) : patchOrFn;
      stored = { ...stored, ...patch };
      return stored;
    },
  };
  let inventoryCalls = 0;
  const inventory = {
    async applyPurchaseBatch(payload) {
      inventoryCalls += 1;
      return payload.map((p, i) => ({
        stockKey: `${p.productRecordId}|${p.size}`, ledgerRecordId: `ledger_${i + 1}`,
        liveRecordIds: [`live_${i + 1}`], movementQuantity: p.quantity,
        direction: '增加', quantity: 1, sampleConsumedQuantity: 0,
        productRecordId: p.productRecordId, consumedLiveRecordIds: [],
      }));
    },
  };
  const ctx = Object.assign(Object.create(arrival), {
    store, inventory, gateway: {},
    inflightInventory: new Map(), enablePurchaseInventory: true,
    orderBatches: { writeAcceptance: async () => ({ updated: true }) },
  });

  const r1 = await arrival.confirmArrivalLocked.call(ctx, taskId, stored, 'ou_test');
  assert.equal(r1.toast.type, 'success');
  assert.equal(stored.status, 'posted', '回读仍 pending 也必须走完成功');
  assert.equal(inventoryCalls, 1);
  const applied = stored.draft.inventory_applied;
  assert.equal(applied['prod_1|40'].inventoryApplied, true);
  assert.deepEqual(applied['prod_1|40'].liveRecordIds, ['live_1']);
  assert.equal(applied['prod_1|41'].productRecordId, 'prod_1');
  assert.deepEqual(calls[0].flatMap((r) => r.liveRecordIds).sort(), ['live_1', 'live_2']);
  const refreshAt = events.indexOf('refresh');
  assert.ok(refreshAt > 0);
  assert.ok(events.slice(0, refreshAt).every((e) => e === 'store.update'),
    '必须先落 inventory_applied（store.update），再 attempt 回读');
  assert.equal(events.length, refreshAt + 2, 'refresh 后只剩最后的 posted 状态更新');

  // 模拟上次在『已落断点、还没写 posted』时中断，再来一次：
  stored = { ...stored, status: 'posting' };
  const r2 = await arrival.confirmArrivalLocked.call(ctx, taskId, stored, 'ou_test');
  assert.equal(r2.toast.type, 'success');
  assert.equal(inventoryCalls, 1, '重试时 inboundEntries=[]，绝不能再 applyPurchaseBatch 一遍');
  assert.equal(calls.length, 2, '重试虽然没新库存要写，也要用草稿里的 liveRecordIds 继续补刷镜像');
  assert.deepEqual(calls[1].flatMap((r) => r.liveRecordIds).sort(), ['live_1', 'live_2']);
  assert.equal(stored.status, 'posted');
});
