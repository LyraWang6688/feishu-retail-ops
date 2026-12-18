'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { InventoryPairAdjustmentService } = require('../src/services/inventoryPairAdjustmentService');

const fakeInventory = ({ counts = [], records = [] } = {}) => {
  const calls = [];
  const effectiveRecords = records.length ? records : counts.flatMap((item) => {
    const rows = [];
    for (let i = 0; i < Number(item.doorBoxCount || 0); i += 1) {
      rows.push({ record_id: `r${item.size}_door_${i}`, fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: [`size${item.size}`] }], 所属状态: '门盒' } });
    }
    for (let i = 0; i < Number(item.sampleCount || 0); i += 1) {
      rows.push({ record_id: `r${item.size}_sample_${i}`, fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: [`size${item.size}`] }], 所属状态: '样品' } });
    }
    return rows;
  });
  return {
    calls,
    gateway: {
      table: (key) => ({
        fields: {
          category: '品类', season: '当季', product: '编号', size: '尺码', state: '所属状态',
          operator: '操作人', behavior: '库存行为', quantityChange: '变动数量', stockKey: '库存键',
          warehouseStaff: '仓库员',
        },
      }),
      listAll: async () => effectiveRecords,
      update: async (key, id, values, options) => { calls.push({ type: 'update', key, id, values, options }); },
      updateBatch: async (key, patches, options) => {
        calls.push({ type: 'updateBatch', key, patches, options });
        return patches.map((patch, index) => ({ recordId: patch.recordId || `batch_${index}` }));
      },
      createBatch: async (key, rows, options) => {
        calls.push({ type: 'ledger', key, rows, options });
        return rows.map((row, index) => ({ recordId: `ledger_${index}` }));
      },
    },
    sizeReferences: {
      resolveLinkedCell: async (cell) => {
        const id = Array.isArray(cell) ? cell[0] : cell;
        const recordId = typeof id === 'object' ? (id?.record_ids || [])[0] : id;
        const matched = String(recordId || '').match(/^size(\d+)$/);
        if (!matched) throw new Error('size missing');
        return { recordId, size: Number(matched[1]) };
      },
    },
    candidatesFromLiveRecords: async () => counts,
    applyChange: async (input) => { calls.push({ type: 'change', ...input }); },
    resolveStockBehavior: async (code) => ({ recordId: `behavior_${code}` }),
  };
};

test('AC-PAIR-1 目标数量与当前一致 ⇒ 不写任何库存', async () => {
  const inventory = fakeInventory({
    counts: [{ size: 42, doorBoxCount: 1, sampleCount: 1 }],
    records: [
      { record_id: 'l1', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: '门盒' } },
      { record_id: 'l2', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: '样品' } },
    ],
  });
  const service = new InventoryPairAdjustmentService({ inventory });
  const result = await service.adjustPairs({
    productRecordId: 'p1', requestId: 'req',
    rows: [{ size: 42, state: '门盒', quantity: 1 }, { size: 42, state: '样品', quantity: 1 }],
  });
  assert.equal(result.changed, 0);
  assert.equal(inventory.calls.length, 0);
});

test('AC-PAIR-1b 总数不变、只改样品→门盒：原地改状态，不增删库存', async () => {
  const inventory = fakeInventory({
    counts: [{ size: 42, doorBoxCount: 1, sampleCount: 1 }],
    records: [
      { record_id: 'l1', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: '门盒' } },
      { record_id: 'l2', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: '样品' } },
    ],
  });
  const service = new InventoryPairAdjustmentService({ inventory });
  const result = await service.adjustPairs({
    productRecordId: 'p1', requestId: 'req',
    rows: [{ size: 42, state: '门盒', quantity: 2 }],
  });
  assert.equal(result.changed, 1);
  assert.equal(inventory.calls.filter((call) => call.type === 'change').length, 0, '不调用 applyChange');
  assert.deepEqual(inventory.calls.filter((call) => call.type === 'update').map((call) => [call.id, call.values.state]), [['l2', '门盒']]);
  const ledger = inventory.calls.find((call) => call.type === 'ledger');
  assert.ok(ledger, '状态调整必须写库存流水');
  assert.deepEqual(ledger.rows[0].behavior, ['behavior_STOCK_TO_DOORBOX']);
});

test('仓库员：人工调整写当前操作人', async () => {
  const inventory = fakeInventory({
    counts: [{ size: 42, doorBoxCount: 1, sampleCount: 1 }],
    records: [
      { record_id: 'l1', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: '门盒', 仓库员: [{ id: 'ou_old' }] } },
      { record_id: 'l2', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: '样品', 仓库员: [{ id: 'ou_old' }] } },
    ],
  });
  const service = new InventoryPairAdjustmentService({ inventory });
  await service.adjustPairs({
    productRecordId: 'p1', requestId: 'req', operatorOpenId: 'ou_new',
    rows: [{ size: 42, state: '门盒', quantity: 2 }],
  });
  const update = inventory.calls.find((call) => call.type === 'update' && call.id === 'l2');
  assert.deepEqual(update.values.warehouseStaff, [{ id: 'ou_new' }]);
});

test('AC-PAIR-1c 状态为空的行也能原地改成门盒', async () => {
  const inventory = fakeInventory({
    counts: [{ size: 42, doorBoxCount: 0, sampleCount: 0 }],
    records: [
      { record_id: 'l1', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: [] } },
    ],
  });
  const service = new InventoryPairAdjustmentService({ inventory });
  const result = await service.adjustPairs({
    productRecordId: 'p1', requestId: 'req',
    rows: [{ size: 42, state: '门盒', quantity: 1 }],
  });
  assert.equal(result.changed, 1);
  assert.deepEqual(inventory.calls.filter((call) => call.type === 'update').map((call) => [call.id, call.values.state]), [['l1', '门盒']]);
  const ledger = inventory.calls.find((call) => call.type === 'ledger');
  assert.ok(ledger, '空状态改成门盒也要写库存流水');
  assert.deepEqual(ledger.rows[0].behavior, ['behavior_STOCK_TO_DOORBOX']);
});

test('AC-PAIR-2 数量/尺码/状态差异逐项走 applyChange（增/减）', async () => {
  const inventory = fakeInventory({
    counts: [
      { size: 42, doorBoxCount: 1, sampleCount: 1 },
      { size: 43, doorBoxCount: 1, sampleCount: 0 },
    ],
  });
  const service = new InventoryPairAdjustmentService({ inventory });
  const result = await service.adjustPairs({
    productRecordId: 'p1', requestId: 'req',
    rows: [
      { size: 42, state: '门盒', quantity: 2 },
      { size: 42, state: '样品', quantity: 0 },
      { size: 44, state: '门盒', quantity: 1 },
    ],
  });
  const changes = inventory.calls.filter((call) => call.type === 'change');
  assert.deepEqual(changes.map((call) => [call.size, call.kind, call.quantity]).sort(), [
    [43, 'STOCK_MANUAL_DECREASE', 1],
    [44, 'STOCK_MANUAL_INCREASE', 1],
  ].sort());
  const increase = changes.find((call) => call.size === 44);
  assert.equal(increase.state, '门盒', '新增行必须用用户选择的状态');
  assert.equal(increase.statePolicy, 'explicit', '人工调整不套自动入库规则');
  assert.ok(result.changed >= 2, '数量调整后还会补状态标签');
});

test('AC-PAIR-CLEAR 显式 clearAll：删除整个货品的全部库存', async () => {
  const inventory = fakeInventory({
    counts: [
      { size: 42, doorBoxCount: 2, sampleCount: 1 },
      { size: 43, doorBoxCount: 1 },
    ],
  });
  const service = new InventoryPairAdjustmentService({ inventory });
  const result = await service.adjustPairs({ productRecordId: 'p1', requestId: 'clear', clearAll: true, rows: [] });
  const changes = inventory.calls.filter((call) => call.type === 'change');
  assert.deepEqual(changes.map((call) => [call.size, call.kind, call.quantity]).sort(), [
    [42, 'STOCK_MANUAL_DECREASE', 3],
    [43, 'STOCK_MANUAL_DECREASE', 1],
  ].sort(), '每个尺码按现有条数全删');
  assert.equal(result.clear_all, true);
  assert.equal(result.changed, 2, '每个尺码一条数量操作');
});

test('AC-PAIR-CLEAR2 clearAll 与 rows 同时传 ⇒ 400（不许隐式清零）', async () => {
  const inventory = fakeInventory({ counts: [{ size: 42, doorBoxCount: 1 }] });
  const service = new InventoryPairAdjustmentService({ inventory });
  await assert.rejects(
    () => service.adjustPairs({
      productRecordId: 'p1', requestId: 'bad', clearAll: true,
      rows: [{ size: 42, state: '门盒', quantity: 1 }],
    }),
    /清零时不能再提交库存行/,
  );
  assert.equal(inventory.calls.length, 0);
});

test('AC-PAIR-CLEAR3 全 0 行但不带 clearAll ⇒ 400（堵掉旧隐式路径）', async () => {
  const inventory = fakeInventory({ counts: [{ size: 42, doorBoxCount: 1 }] });
  const service = new InventoryPairAdjustmentService({ inventory });
  await assert.rejects(
    () => service.adjustPairs({
      productRecordId: 'p1', requestId: 'zero',
      rows: [{ size: 42, state: '门盒', quantity: 0 }],
    }),
    /请至少保留一行数量大于 0 的库存/,
  );
  assert.equal(inventory.calls.length, 0);
});

test('AC-PAIR-AUDIT 手工调整写入带 inventoryManual 审计关联键', async () => {
  const inventory = fakeInventory({
    counts: [{ size: 42, doorBoxCount: 1, sampleCount: 1 }],
    records: [
      { record_id: 'l1', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: '门盒' } },
      { record_id: 'l2', fields: { 编号: [{ record_ids: ['p1'] }], 尺码: [{ record_ids: ['size42'] }], 所属状态: '样品' } },
    ],
  });
  const service = new InventoryPairAdjustmentService({ inventory });
  await service.adjustPairs({
    productRecordId: 'p1', requestId: 'req-audit',
    rows: [{ size: 42, state: '门盒', quantity: 2 }],
  });
  const update = inventory.calls.find((call) => call.type === 'update');
  const ledger = inventory.calls.find((call) => call.type === 'ledger');
  assert.equal(update.options.correlation.audit_domain, 'inventoryManual');
  assert.equal(update.options.correlation.task_id, 'req-audit');
  assert.equal(ledger.options.correlation.audit_domain, 'inventoryManual');
});

test('AC-PAIR-MIRROR 手工新增库存：带上 liveInventory id+货品 id 补刷；补刷异常只 warn 不判调整失败', async () => {
  const make = () => fakeInventory({ counts: [] });
  const inventory = make();
  const origApplyChange = inventory.applyChange;
  inventory.applyChange = async (input) => {
    await origApplyChange(input);
    return { liveRecordIds: ['new-live-1'] };
  };
  const refreshCalls = [];
  const service = new InventoryPairAdjustmentService({
    inventory,
    refreshLiveInventoryMirror: async (...args) => { refreshCalls.push(args); },
  });
  await service.adjustPairs({
    productRecordId: 'p1', requestId: 'req-mirror',
    rows: [{ size: 44, state: '门盒', quantity: 1 }],
  });
  assert.equal(refreshCalls.length, 1, '有新增库存就必须补刷一次');
  assert.equal(refreshCalls[0][0], inventory.gateway);
  assert.deepEqual(refreshCalls[0][1], [{ liveRecordIds: ['new-live-1'], productRecordId: 'p1' }]);
  assert.equal(refreshCalls[0][2].source, 'inventory_pair_adjustment');

  const failInventory = make();
  failInventory.applyChange = async () => ({ liveRecordIds: ['new-live-1'] });
  const failingService = new InventoryPairAdjustmentService({
    inventory: failInventory,
    refreshLiveInventoryMirror: async () => { throw new Error('实时库存镜像回读不完整：1 条缺少库存键/recordID'); },
  });
  await assert.doesNotReject(
    () => failingService.adjustPairs({ productRecordId: 'p1', requestId: 'req-mirror-fail', rows: [{ size: 44, state: '门盒', quantity: 1 }] }),
    '库存已经写成功：补刷辅助异常不能把调整判失败',
  );
});
