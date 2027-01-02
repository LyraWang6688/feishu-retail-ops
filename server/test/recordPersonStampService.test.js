'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRecordPersonStampService, operatorOf } = require('../src/services/recordPersonStampService');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { DEFAULT_BLOCKED_OPEN_IDS } = require('../src/config/personFields');
const {
  setSharedAppRouter, resetSharedAppRouter,
} = require('../src/services/feishuAppRouter');
const { remember } = require('../src/services/personOpenIdMap');

const withSource = async (source, run) => {
  setSharedAppRouter({ currentSource: () => source });
  try { return await run(); } finally { resetSharedAppRouter(); }
};

const make = () => {
  const writes = [];
  return {
    writes,
    gateway: {
      async update(tableKey, recordId, values) {
        writes.push({ tableKey, recordId, values });
      },
    },
  };
};

test('事件新增记录：上新员 / 打印者写实际操作人', async () => {
  const { gateway, writes } = make();
  const service = createRecordPersonStampService({ gateway });
  const actions = [{ action: 'record_added', record_id: 'rec_1', operator_id: { open_id: 'ou_1' } }];
  await withSource('agent', async () => {
    await service.handle('product', actions);
    await service.handle('labelPrintRequest', actions);
  });
  assert.deepEqual(writes[0].values, { newStaff: [{ id: 'ou_1' }] });
  assert.deepEqual(writes[1].values, { printedBy: [{ id: 'ou_1' }] });
});

test('标签打印：应用号 open_id 不写打印者', async () => {
  const { gateway, writes } = make();
  const service = createRecordPersonStampService({ gateway });
  await withSource('agent', async () => {
    await service.handle('labelPrintRequest', [{ action: 'record_added', record_id: 'rec_bot', operator_id: { open_id: 'ou_dc362967efb60353902b7d7f43756c84' } }]);
  });
  assert.deepEqual(writes, []);
});

test('只写 record_added；没有操作人就不猜', async () => {
  const { gateway, writes } = make();
  const service = createRecordPersonStampService({ gateway });
  await withSource('agent', async () => {
    await service.handle('product', [{ action: 'record_edited', record_id: 'rec_1', operator_id: { open_id: 'ou_1' } }]);
    await service.handle('labelPrintRequest', [{ action: 'record_added', record_id: 'rec_2' }]);
  });
  assert.deepEqual(writes, []);
  assert.equal(operatorOf({ operator: 'ou_2' }), 'ou_2');
});

test('标签打印：已有打印者的记录不再重复回填；空打印者仍回填', async () => {
  const writes = [];
  const row = (printedBy) => ({ fields: { 打印者: printedBy } });
  let current = row([{ id: 'ou_9', name: '邯美皮鞋2号' }]);
  const gateway = {
    async get() { return current; },
    async update(tableKey, recordId, values) { writes.push({ tableKey, recordId, values }); },
  };
  const service = createRecordPersonStampService({ gateway });
  const actions = [{ action: 'record_added', record_id: 'rec_1', operator_id: { open_id: 'ou_1' } }];
  await withSource('agent', async () => {
    await service.handle('labelPrintRequest', actions);
    assert.deepEqual(writes, [], '已有打印者 → 跳过 record_added 的重复回填');
    current = row([]);
    await service.handle('labelPrintRequest', actions);
  });
  assert.deepEqual(writes[0].values, { printedBy: [{ id: 'ou_1' }] }, '打印者为空 → 正常补写');
});

test('切到备份应用且事件操作人无跨应用映射 ⇒ 跳过写入（不发注定 1254066 的更新）', async () => {
  const { gateway, writes } = make();
  const service = createRecordPersonStampService({ gateway });
  await withSource('data', async () => {
    await service.handle('product', [{
      action: 'record_added', record_id: 'rec_unmapped', operator_id: { open_id: 'ou_unmappedEvent1' },
    }]);
  });
  assert.deepEqual(writes, []);
});

test('切到备份应用但已有映射 ⇒ 使用 data 命名空间的 open_id 写入', async () => {
  const { gateway, writes } = make();
  remember('ou_agentEventMapX', 'ou_dataStaffMapX');
  const service = createRecordPersonStampService({ gateway });
  await withSource('data', async () => {
    await service.handle('product', [{
      action: 'record_added', record_id: 'rec_mapped', operator_id: { open_id: 'ou_agentEventMapX' },
    }]);
  });
  assert.deepEqual(writes, [{ tableKey: 'product', recordId: 'rec_mapped', values: { newStaff: [{ id: 'ou_dataStaffMapX' }] } }]);
});

test('货品遗留上新员分支同样过滤禁止名单 / 非法 open_id', async () => {
  const { gateway, writes } = make();
  const service = createRecordPersonStampService({ gateway });
  await withSource('agent', async () => {
    await service.handle('product', [{
      action: 'record_added', record_id: 'rec_bot', operator_id: { open_id: DEFAULT_BLOCKED_OPEN_IDS[0] },
    }]);
    await service.handle('product', [{
      action: 'record_added', record_id: 'rec_bad', operator_id: { open_id: 'not-an-open-id' },
    }]);
  });
  assert.deepEqual(writes, []);
});
