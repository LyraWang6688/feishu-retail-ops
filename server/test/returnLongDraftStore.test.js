'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createReturnLongDraftStore } = require('../src/services/returnLongDraftStore');

test('退货长期草稿：保存 / 读取 / 每次保存续期 / 过期后清空旧草稿', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'return-long-store-'));
  try {
    let now = Date.parse('2026-12-05T12:00:00.000Z');
    const store = createReturnLongDraftStore({ dir, ttlMs: 1000, now: () => now });
    await store.update('ou_a', () => ({ return_draft: { version: 1, product_record_id: 'p1', entries: [{ size: 39, quantity: 2 }] } }));
    assert.equal((await store.get('ou_a')).return_draft.entries[0].quantity, 2);
    assert.equal((await store.get('ou_a')).expires_at, '2026-12-05T12:00:01.000Z');

    now += 900;
    await store.update('ou_a', (current) => ({ multi_items: { 'return:pending': { items: [{ size: 40 }] } } }));
    assert.equal((await store.get('ou_a')).multi_items['return:pending'].items.length, 1);
    assert.equal((await store.get('ou_a')).expires_at, '2026-12-05T12:00:01.900Z');

    now += 1001;
    assert.equal(await store.get('ou_a'), null);
    await store.update('ou_a', () => ({ return_draft: { version: 1 } }));
    const fresh = await store.get('ou_a');
    assert.deepEqual(fresh.multi_items, {}, '过期后不把上一周期清单带回来');
    assert.equal(fresh.return_draft.version, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
