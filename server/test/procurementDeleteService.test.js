'use strict';

/**
 * ⭐ 2026-12-03（业务负责人）：「已报货批次整批删除」的服务层判据。
 *
 * 口径：只删**报货状态**（发生行为 = 报货）且**本人报的**批次；只动
 * 「供应主表」+「采购明细」两张表；明细 → 主表的顺序固定；重复删幂等。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createProcurementDeleteService } = require('../src/services/procurementDeleteService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { PROCUREMENT_PAGE } = require('../src/config/procurementPage');

const BATCH_FIELDS = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;
const REQUEST_FIELDS = V1_BITABLE_SCHEMA.tables.purchaseRequest.fields;
const ARRIVED_FIELD = V1_BITABLE_SCHEMA.tables.purchaseRequest.readOnlyFields.arrivedQuantity.name;

const makeBatch = (overrides = {}) => ({
  record_id: 'b1',
  fields: {
    [BATCH_FIELDS.batchNo]: 'CGD-20261203-0001',
    [BATCH_FIELDS.reportedBy]: [{ id: 'ou_a', name: '赵瑞玲' }],
    [BATCH_FIELDS.behavior]: [{ record_ids: ['bh_order'] }],
    [BATCH_FIELDS.details]: [{ record_ids: ['d1', 'd2'] }],
    ...overrides,
  },
});

const makeDetails = (arrived = 0) => ([
  { record_id: 'd1', fields: { [REQUEST_FIELDS.batchNo]: [{ record_ids: ['b1'] }], [ARRIVED_FIELD]: arrived } },
  { record_id: 'd2', fields: { [REQUEST_FIELDS.batchNo]: [{ record_ids: ['b1'] }], [ARRIVED_FIELD]: 0 } },
]);

const makeHarness = ({ batch = makeBatch(), details = makeDetails(), deleteBatchError = null } = {}) => {
  const calls = [];
  const snapshots = [];
  const marked = [];
  const gateway = {
    listAll: async (table) => {
      calls.push({ op: 'listAll', table });
      return table === 'purchaseRequest' ? details : [];
    },
    getBatch: async (table, ids) => {
      calls.push({ op: 'getBatch', table, ids });
      return (details || []).filter((row) => ids.includes(row.record_id));
    },
    deleteBatch: async (table, ids) => {
      calls.push({ op: 'deleteBatch', table, ids });
      if (deleteBatchError) throw deleteBatchError;
      return ids.map((recordId) => ({ recordId, deleted: true }));
    },
    delete: async (table, id) => { calls.push({ op: 'delete', table, id }); return true; },
  };
  const service = createProcurementDeleteService({
    gateway,
    schema: V1_BITABLE_SCHEMA,
    config: PROCUREMENT_PAGE,
    orderBatches: { findByBatchNo: async (batchNo) => (batchNo === 'CGD-20261203-0001' ? batch : null) },
    references: { resolveBehavior: async () => ({ recordId: 'bh_order' }) },
    batchLocator: { markBatchDeleted: async (batchNo) => { marked.push(batchNo); return { updated: 1 }; } },
    snapshot: async (payload) => { snapshots.push(payload); return '/tmp/snapshot.json'; },
  });
  return { service, calls, snapshots, marked, gateway };
};

test('AC-PD0 🔴 源码哨兵：只碰两张表 —— 不 require 库存 / 交易 / 销售 / 实时库存的 service', () => {
  const src = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', 'src/services/procurementDeleteService.js'), 'utf8',
  );
  assert.ok(src.includes("deleteBatch('purchaseRequest'"), '明细走 deleteBatch(purchaseRequest) ✓');
  assert.ok(src.includes("delete('purchaseOrderBatch'"), '主表走 delete(purchaseOrderBatch) ✓');
  for (const forbidden of ['inventoryService', 'applyPurchase', 'paymentTransaction', 'salesEntryService', 'liveInventory']) {
    assert.equal(src.includes(forbidden), false, `⛔ 删除链路不许引 ${forbidden}（P交易/库存/实时库存都不受影响）`);
  }
});

test('AC-PD1 ⭐⭐ 成功：先删明细、再删主表；只碰采购明细 + 供应主表；快照 + 本地映射都做', async () => {
  const h = makeHarness();
  const result = await h.service.remove({ openId: 'ou_a', batchNo: 'CGD-20261203-0001', requestId: 'req1' });
  assert.equal(result.ok, true);
  assert.equal(result.detailCount, 2);
  assert.deepEqual(h.calls.filter((c) => c.op === 'deleteBatch'), [
    { op: 'deleteBatch', table: 'purchaseRequest', ids: ['d1', 'd2'] },
  ]);
  assert.deepEqual(h.calls.filter((c) => c.op === 'delete'), [
    { op: 'delete', table: 'purchaseOrderBatch', id: 'b1' },
  ]);
  // 🔴 顺序：明细在主表之前
  const order = h.calls.filter((c) => c.op === 'deleteBatch' || c.op === 'delete').map((c) => c.table);
  assert.deepEqual(order, ['purchaseRequest', 'purchaseOrderBatch'], '必须**先明细后主表**（反过来明细会成孤儿）');
  // 🔴 只碰两张表（任何调用都不许出现别的表）
  const tables = [...new Set(h.calls.map((c) => c.table).filter(Boolean))].sort();
  assert.deepEqual(tables, ['purchaseOrderBatch', 'purchaseRequest'], '只允许这两张表');
  assert.equal(h.snapshots.length, 1, '删前必须落快照（可人工恢复）');
  assert.equal(h.snapshots[0].details.length, 2);
  assert.deepEqual(h.marked, ['CGD-20261203-0001'], '本地群话题映射要标记 deleted');
});

test('AC-PD2 🔴 非本人报的 ⇒ 拒（not_owner），零删除、零快照', async () => {
  const h = makeHarness();
  const result = await h.service.remove({ openId: 'ou_other', batchNo: 'CGD-20261203-0001' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'not_owner');
  assert.equal(h.calls.filter((c) => c.op === 'delete' || c.op === 'deleteBatch').length, 0);
  assert.equal(h.snapshots.length, 0);
});

test('AC-PD3 🔴 发生行为 = 入库（已验收）⇒ 拒（not_deletable），零删除', async () => {
  const h = makeHarness({ batch: makeBatch({ [BATCH_FIELDS.behavior]: [{ record_ids: ['bh_in'] }] }) });
  const result = await h.service.remove({ openId: 'ou_a', batchNo: 'CGD-20261203-0001' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'not_deletable');
  assert.equal(h.calls.filter((c) => c.op === 'delete' || c.op === 'deleteBatch').length, 0);
});

test('AC-PD4 ⭐ 重复删幂等：主表已经不在 ⇒ ok + alreadyDeleted（不报错、不重复删）', async () => {
  const h = makeHarness();
  const result = await h.service.remove({ openId: 'ou_a', batchNo: 'CGD-19990101-0001' });
  assert.equal(result.ok, true);
  assert.equal(result.alreadyDeleted, true);
  assert.equal(result.message, PROCUREMENT_PAGE.batchDelete.texts.alreadyDeleted, '重复删的人话 = 「已经删过了」');
  assert.equal(h.calls.filter((c) => c.op === 'delete' || c.op === 'deleteBatch').length, 0);
});

test('AC-PD5 🔴 只读兜底：明细「已入库数量」> 0 ⇒ 拒（already_inbound），零删除', async () => {
  const h = makeHarness({ details: makeDetails(2) });
  const result = await h.service.remove({ openId: 'ou_a', batchNo: 'CGD-20261203-0001' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'already_inbound');
  assert.equal(h.calls.filter((c) => c.op === 'delete' || c.op === 'deleteBatch').length, 0);
});

test('AC-PD6 🔴 明细批量删部分失败 ⇒ 如实抛；**主表一个字节都不动**（不许留半截）', async () => {
  const error = Object.assign(new Error('batch delete partial'), {
    bitablePartialDelete: true, bitableDeletedRecordIds: ['d1'],
  });
  const h = makeHarness({ deleteBatchError: error });
  await assert.rejects(
    () => h.service.remove({ openId: 'ou_a', batchNo: 'CGD-20261203-0001' }),
    /partial/,
  );
  assert.equal(h.calls.filter((c) => c.op === 'delete').length, 0, '明细没删干净 ⇒ 主表不许删');
});

test('AC-PD7 ⭐ 没有「供应主表.采购明细」关联（老批次）⇒ 严格按批次号关联过滤，不多删', async () => {
  const details = [
    { record_id: 'd1', fields: { [REQUEST_FIELDS.batchNo]: [{ record_ids: ['b1'] }], [ARRIVED_FIELD]: 0 } },
    { record_id: 'dX', fields: { [REQUEST_FIELDS.batchNo]: [{ record_ids: ['b2'] }], [ARRIVED_FIELD]: 0 } },
    { record_id: 'dY', fields: { [ARRIVED_FIELD]: 0 } },
  ];
  const h = makeHarness({
    batch: makeBatch({ [BATCH_FIELDS.details]: [] }),
    details,
  });
  const result = await h.service.remove({ openId: 'ou_a', batchNo: 'CGD-20261203-0001' });
  assert.equal(result.ok, true);
  assert.deepEqual(h.calls.filter((c) => c.op === 'deleteBatch')[0].ids, ['d1'],
    '只删**真的属于这一批**的明细（无关联 / 别的批次都不许动）');
});
