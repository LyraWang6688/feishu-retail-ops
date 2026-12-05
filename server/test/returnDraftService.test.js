'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JsonTaskStore } = require('../src/infrastructure/jsonTaskStore');
const { createReturnDraft } = require('../src/routes/scanPage/sessionFlow');

const make = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'return-draft-'));
  const store = new JsonTaskStore({ dir, idField: 'session_id' });
  const sessions = {
    store, idOf: (id) => String(id),
    ensure: async (id) => { await store.createIfAbsent({ session_id: String(id) }); },
  };
  return createReturnDraft({ writeService: { sessions } });
};

const draft = (qty = 2) => ({
  version: 1, product_record_id: 'rec_a', entries: [{ size: 39, quantity: qty }], amount_cents: 10000,
});

test('退货草稿：保存 / 读取 / 清空；当前页数量金额进现有会话', async () => {
  const service = make();
  const saved = await service.writeReturnDraft('ou_a', draft(2));
  assert.equal(saved.product_record_id, 'rec_a');
  assert.equal(saved.entries[0].quantity, 2);
  const read = await service.readReturnDraft('ou_a');
  assert.equal(read.amount_cents, 10000);
  assert.equal(read.amount_source, 'manual', '老草稿没有来源 ⇒ 按手填金额保留');
  await service.clearReturnDraft('ou_a');
  assert.equal(await service.readReturnDraft('ou_a'), null);
});

test('退货草稿：空条目 = 清空；按会话隔离', async () => {
  const service = make();
  await service.writeReturnDraft('ou_a', draft(2));
  await service.writeReturnDraft('ou_b', draft(3));
  await service.writeReturnDraft('ou_a', { ...draft(2), entries: [] });
  assert.equal(await service.readReturnDraft('ou_a'), null);
  assert.equal((await service.readReturnDraft('ou_b')).entries[0].quantity, 3);
});

test('退货草稿：金额来源 auto / manual 原样保存', async () => {
  const service = make();
  await service.writeReturnDraft('ou_a', { ...draft(2), amount_source: 'auto' });
  assert.equal((await service.readReturnDraft('ou_a')).amount_source, 'auto');
  await service.writeReturnDraft('ou_a', { ...draft(2), amount_source: 'manual' });
  assert.equal((await service.readReturnDraft('ou_a')).amount_source, 'manual');
});

test('退货草稿：只有退货原因也会保存，刷新后能恢复', async () => {
  const service = make();
  await service.writeReturnDraft('ou_a', { ...draft(2), entries: [], amount_cents: null, return_reason: '颜色不对' });
  const read = await service.readReturnDraft('ou_a');
  assert.equal(read.return_reason, '颜色不对');
  assert.deepEqual(read.entries, []);
});

test('退货草稿：非 v1 快照不落盘（旧形状不恢复）', async () => {
  const service = make();
  assert.equal(await service.writeReturnDraft('ou_a', { ...draft(2), version: 0 }), null);
  assert.equal(await service.readReturnDraft('ou_a'), null);
});
