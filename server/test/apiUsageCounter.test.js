'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApiUsageCounter, instrumentClient } = require('../src/services/apiUsageCounter');

test('API 计数：读/写分开，按天落盘，跨天切分', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'api-usage-'));
  let now = Date.parse('2026-12-14T10:00:00+08:00');
  const c = createApiUsageCounter({ dir, now: () => now });
  c.bump('read'); c.bump('read'); c.bump('write'); c.flush();
  let d1 = JSON.parse(fs.readFileSync(path.join(dir, '2026-12-14.json'), 'utf8'));
  assert.deepEqual([d1.read, d1.write], [2, 1]);
  now = Date.parse('2026-12-15T00:01:00+08:00');
  c.bump('read'); c.flush();
  const d2 = JSON.parse(fs.readFileSync(path.join(dir, '2026-12-15.json'), 'utf8'));
  assert.deepEqual([d2.read, d2.write], [1, 0]);
});

test('API 计数：instrumentClient 按方法归类（list=读 / create=写）', () => {
  const calls = [];
  const client = { bitable: { appTableRecord: {
    list: async () => ({ data: {} }),
    create: async () => ({ data: {} }),
  } } };
  instrumentClient(client);
  const before = require('../src/services/apiUsageCounter').counter.snapshot();
  client.bitable.appTableRecord.list({});
  client.bitable.appTableRecord.create({});
  const after = require('../src/services/apiUsageCounter').counter.snapshot();
  assert.ok(after.read >= before.read + 1);
  assert.ok(after.write >= before.write + 1);
});