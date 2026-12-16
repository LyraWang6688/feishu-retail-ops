'use strict';
process.env.FEISHU_V1_ACCESSORY_TABLE_ID = process.env.FEISHU_V1_ACCESSORY_TABLE_ID || 'tbl_test_accessory';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { createCloudDriveSyncDispatcher } = require('../src/services/cloudDriveSyncDispatcher');

const PRODUCT_TABLE = V1_BITABLE_SCHEMA.tables.product.tableId;
const ACCESSORY_TABLE = V1_BITABLE_SCHEMA.tables.accessory.tableId;

test('dispatcher：按登记表的表 / triggers 分派；未命中动作不调 handler', async () => {
  let got = null;
  const service = {
    sampleImageDrive: { handleTableChanges: async (list) => { got = list; return { results: [] }; } },
    accessorySampleImageDrive: { handleTableChanges: async () => { throw new Error('不该走配品'); } },
  };
  const dispatcher = createCloudDriveSyncDispatcher(service);
  const actions = [
    { record_id: 'p1', action: 'record_added' },
    { record_id: 'p2', action: 'record_edited' },
  ];
  await dispatcher.handleTableChanges(PRODUCT_TABLE, actions);
  assert.deepEqual(got, [actions[0]], '只把命中的 record_added 传给 handler');
});

test('dispatcher：配品表走配品 handler，别的表不走', async () => {
  const calls = { product: 0, accessory: 0 };
  const service = {
    sampleImageDrive: { handleTableChanges: async () => { calls.product += 1; return {}; } },
    accessorySampleImageDrive: { handleTableChanges: async () => { calls.accessory += 1; return {}; } },
  };
  const dispatcher = createCloudDriveSyncDispatcher(service);
  await dispatcher.handleTableChanges(ACCESSORY_TABLE, [{ record_id: 'a1', action: 'record_added' }]);
  await dispatcher.handleTableChanges('tbl_unknown_test', [{ record_id: 'x', action: 'record_added' }]);
  assert.deepEqual(calls, { product: 0, accessory: 1 });
});

test('dispatcher：handler 抛错不向外炸（由来源自己的原日志事件名记录）', async () => {
  const service = { sampleImageDrive: { handleTableChanges: async () => { throw new Error('云盘炸了'); } } };
  const dispatcher = createCloudDriveSyncDispatcher(service);
  const result = await dispatcher.handleTableChanges(PRODUCT_TABLE, [{ record_id: 'p1', action: 'record_added' }]);
  assert.equal(result.handled, true);
  assert.equal(result.failed, true);
});

test('dispatcher：handler 没接线 ⇒ 返回 handler_not_wired，不抛错', async () => {
  const dispatcher = createCloudDriveSyncDispatcher({});
  const result = await dispatcher.handleTableChanges(PRODUCT_TABLE, [{ record_id: 'p1', action: 'record_added' }]);
  assert.equal(result.handled, false);
  assert.equal(result.reason, 'handler_not_wired');
});
