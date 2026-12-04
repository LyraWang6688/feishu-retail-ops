'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSalesOrderNoCache, getSharedSalesOrderNoCache } = require('../src/services/salesOrderNoCache');

const make = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sale-order-no-'));
  let clock = Date.parse('2026-10-26T10:00:00+08:00');
  const calls = { list: 0 };
  const external = new Set();
  const gateway = {
    table: () => ({ fields: { orderNo: '销售单号' } }),
    listByFilter: async (table, expression) => {
      calls.list += 1;
      const exact = /="([^"]+)"/.exec(String(expression || ''));
      if (exact && external.has(exact[1])) {
        return [{ record_id: 'external', fields: { 销售单号: exact[1] } }];
      }
      return [
        { record_id: 'a', fields: { 销售单号: 'XSD-20261026-0003' } },
        { record_id: 'b', fields: { 销售单号: 'XSD-20261026-0007' } },
        { record_id: 'c', fields: { 销售单号: 'XSD-20261025-0099' } },
      ];
    },
  };
  const cache = createSalesOrderNoCache({ gateway, file: path.join(dir, 'cache.json'), now: () => clock });
  return { cache, calls, external, dir, advance: (ms) => { clock += ms; }, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
};

test('第一次从当天最大号开始，之后本地递增；每次取号只做一次单号占用检查', async () => {
  const h = make();
  try {
    const a = await h.cache.next();
    assert.equal(a.orderNo, 'XSD-20261026-0008');
    assert.equal(h.calls.list, 2, '首次：初始化读表 + 单号占用检查');
    const b = await h.cache.next();
    assert.equal(b.orderNo, 'XSD-20261026-0009');
    assert.equal(h.calls.list, 3, '之后只多一次单号占用检查，不整表读');
  } finally { h.cleanup(); }
});

test('别的入口已把号写进主表 ⇒ 本地缓存必须跳过并重新取号', async () => {
  const h = make();
  try {
    h.external.add('XSD-20261026-0008');
    h.external.add('XSD-20261026-0009');
    const a = await h.cache.next();
    assert.equal(a.orderNo, 'XSD-20261026-0010');
  } finally { h.cleanup(); }
});

test('持久化后新实例继续用同一个序号', async () => {
  const h = make();
  try {
    await h.cache.next();
    const second = createSalesOrderNoCache({
      gateway: { table: () => ({ fields: { orderNo: '销售单号' } }), listByFilter: async () => [] },
      file: h.cache.file,
      now: () => Date.parse('2026-10-26T11:00:00+08:00'),
    });
    const n = await second.next();
    assert.equal(n.orderNo, 'XSD-20261026-0009');
  } finally { h.cleanup(); }
});

test('跨天重新从表里初始化；bump 可推进序号', async () => {
  const h = make();
  try {
    const a = await h.cache.next();
    assert.equal(a.sequence, 8);
    h.cache.bump(20);
    const b = await h.cache.next();
    assert.equal(b.sequence, 21);
    h.advance(24 * 60 * 60 * 1000);
    const c = await h.cache.next();
    assert.equal(c.date, '20261027');
    assert.equal(c.sequence, 1);
  } finally { h.cleanup(); }
});
test('共享取号：只有启动/跨天一次读表，之后 0 读；别的实例 bump 会被看到', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sale-order-shared-'));
  const file = path.join(dir, 'shared.json');
  let reads = 0;
  const gateway = {
    table: () => ({ fields: { orderNo: '销售单号' } }),
    listByFilter: async () => {
      reads += 1;
      return [{ record_id: 'a', fields: { 销售单号: 'XSD-20261026-0003' } }];
    },
  };
  try {
    const shared = getSharedSalesOrderNoCache({ gateway, file, now: () => Date.parse('2026-10-26T10:00:00+08:00') });
    const a = await shared.next();
    assert.equal(a.orderNo, 'XSD-20261026-0004');
    assert.equal(reads, 1, '启动/跨天只校准一次');
    const b = await shared.next();
    assert.equal(b.orderNo, 'XSD-20261026-0005');
    assert.equal(reads, 1, '之后取号 0 次飞书');

    // 另一个实例（比如留存款抵扣拿到的同一份）bump 后，共享实例下一次能看到。
    const other = createSalesOrderNoCache({ gateway, file, now: () => Date.parse('2026-10-26T10:05:00+08:00') });
    other.bump(10);
    const c = await shared.next();
    assert.equal(c.orderNo, 'XSD-20261026-0011');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('启动预热只校准不占号；与首次 next 并发只读一次', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sale-order-warm-'));
  const file = path.join(dir, 'warm.json');
  let reads = 0;
  const gateway = {
    table: () => ({ fields: { orderNo: '销售单号' } }),
    listByFilter: async () => {
      reads += 1;
      await new Promise((resolve) => setImmediate(resolve));
      return [{ record_id: 'a', fields: { 销售单号: 'XSD-20261026-0007' } }];
    },
  };
  try {
    const cache = createSalesOrderNoCache({ gateway, file, now: () => Date.parse('2026-10-26T10:00:00+08:00'), verifyTaken: false });
    const [warmed, first] = await Promise.all([cache.warmup(), cache.next()]);
    assert.equal(reads, 1, '预热与首次取号共用同一次校准');
    assert.equal(warmed.date, '20261026');
    assert.equal(first.orderNo, 'XSD-20261026-0008');
    assert.equal(cache._state().lastSeq, 8);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
