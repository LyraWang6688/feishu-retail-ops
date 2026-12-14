'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMirrorStore } = require('../src/services/mirror/mirrorStore');
const { createConfigReader } = require('../src/services/mirror/configRead');

const setup = (gatewayImpl) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mir-cfg-'));
  const mirror = createMirrorStore({ dir, tables: ['product'], flushDelayMs: 0 });
  mirror.load();
  let clock = 1000;
  let calls = 0;
  const gateway = gatewayImpl || { async listAll() { calls += 1; return [{ record_id: 'p1', fields: { 编号: 'A' + calls } }]; } };
  const reader = createConfigReader({ getMirror: () => mirror, gateway, now: () => clock, ttlOf: () => 100 });
  return { mirror, reader, tick: (ms) => { clock += ms; }, calls: () => calls, dir };
};

test('镜像配置读：首次刷新，TTL 内不再打飞书', async () => {
  const { reader, calls, tick, mirror, dir } = setup();
  const first = await reader.readTable('product');
  assert.equal(first.length, 1);
  tick(50);
  const second = await reader.readTable('product');
  assert.deepEqual(second, first);
  assert.equal(calls(), 1);
  assert.equal(mirror.count('product'), 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('镜像配置读：TTL 过期后自动刷新；markStale 下一次读刷新', async () => {
  const { reader, calls, tick, dir } = setup();
  await reader.readTable('product');
  tick(100);
  const again = await reader.readTable('product');
  assert.equal(calls(), 2);
  assert.equal(again[0].fields['编号'], 'A2');
  reader.markStale('product');
  await reader.readTable('product');
  assert.equal(calls(), 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('镜像配置读：fresh 强制刷新，失败必须抛错，不拿旧值写库', async () => {
  let fail = false;
  let calls = 0;
  const { reader, dir } = setup({ async listAll() { calls += 1; if (fail) throw new Error('quota'); return [{ record_id: 'p1', fields: { 编号: 'B' + calls } }]; } });
  await reader.readTable('product');
  fail = true;
  await assert.rejects(() => reader.readTable('product', { fresh: true }), /quota/);
  assert.equal(calls, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('镜像配置读：普通读刷新失败保留旧镜像不抛错；并发过期只刷新一次', async () => {
  let fail = false;
  let calls = 0;
  const { reader, tick, dir } = setup({ async listAll() { calls += 1; await new Promise((r) => setTimeout(r, 5)); if (fail) throw new Error('quota'); return [{ record_id: 'p1', fields: { 编号: 'C' + calls } }]; } });
  await reader.readTable('product');
  tick(100);
  fail = true;
  const old = await reader.readTable('product', { fresh: false });
  assert.equal(old.length, 1, '刷新失败仍返回旧镜像');
  assert.equal(calls, 2);
  fail = false;
  reader.markStale('product');
  const [a, b] = await Promise.all([reader.readTable('product'), reader.readTable('product')]);
  assert.equal(calls, 3, '并发过期读只触发一次刷新');
  assert.deepEqual(a, b);
  fs.rmSync(dir, { recursive: true, force: true });
});
