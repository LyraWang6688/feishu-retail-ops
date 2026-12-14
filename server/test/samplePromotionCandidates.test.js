'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
const { groupSampleCandidates } = require('../src/services/samplePromotionCandidates');

const F = V1_BITABLE_SCHEMA.tables.liveInventory.fields;
const row = (state, size) => ({ fields: { [F.state]: state, [F.size]: size } });
const groupService = { get: async (id) => (String(id) !== 'g1' ? null : ({ recordId: 'g1', members: [
  { recordId: 'p1', itemNo: '507', color: '米紫', rows: [row('门盒', '42'), row('样品', '41'), row('', '43')] },
  { recordId: 'p2', itemNo: '508', color: '黑色', rows: [row('门盒', '40'), row('门盒', '42')] },
] })) };

test('组候选：只取门盒/空状态，带 productRecordId，按货号+尺码排序', async () => {
  const out = await groupSampleCandidates({ groupService, groupId: 'g1', currentProductId: 'p1' });
  assert.deepEqual(out.map((x) => [x.itemNo, x.size, x.productRecordId]), [
    ['507', '42', 'p1'], ['507', '43', 'p1'], ['508', '40', 'p2'], ['508', '42', 'p2'],
  ]);
});

test('组候选：当前货品不在组里 ⇒ 返回 null（回退单品逻辑）', async () => {
  assert.equal(await groupSampleCandidates({ groupService, groupId: 'g1', currentProductId: 'px' }), null);
  assert.equal(await groupSampleCandidates({ groupService, groupId: 'nope', currentProductId: 'p1' }), null);
});