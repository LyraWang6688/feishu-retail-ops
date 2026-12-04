'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPageReadPolicy } = require('../src/services/pageReadPolicy');

const transient = () => Object.assign(new Error('Data not ready'), { code: 1254607 });

test('页面读：快失败才重试 1 次', async () => {
  let calls = 0;
  const policy = createPageReadPolicy({ singleMs: 100, fastFailMs: 1000, sleep: async () => {}, retry: { maxRetries: 1 } });
  const value = await policy.read('t', async () => { calls += 1; if (calls === 1) throw transient(); return 'ok'; });
  assert.equal(value, 'ok');
  assert.equal(calls, 2);
});

test('页面读：已等很久的失败不再重试；确定性错误也不重试', async () => {
  let slowCalls = 0;
  const slow = createPageReadPolicy({ singleMs: 200, fastFailMs: 10, sleep: async () => {}, retry: { maxRetries: 1 } });
  await assert.rejects(() => slow.read('slow', async () => {
    slowCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 30));
    throw transient();
  }));
  assert.equal(slowCalls, 1);
  let hardCalls = 0;
  const hard = createPageReadPolicy({ singleMs: 100, fastFailMs: 1000, sleep: async () => {}, retry: { maxRetries: 1 } });
  await assert.rejects(() => hard.read('hard', async () => { hardCalls += 1; throw Object.assign(new Error('field'), { code: 1254045 }); }));
  assert.equal(hardCalls, 1);
});

test('页面读：单次超时与整页总预算都会截断', async () => {
  // withTimeout 的定时器是 unref 的（生产上不能拖住进程）；测试里单独留一个 ref 定时器，
  // 否则 Node test 会认为事件循环已空，把这条用例标成 cancelledByParent。
  const keepAlive = setTimeout(() => {}, 100);
  try {
    const p = createPageReadPolicy({ singleMs: 10, totalMs: 15, fastFailMs: 1000, sleep: async () => {}, retry: { maxRetries: 0 } });
    await assert.rejects(() => p.read('never', () => new Promise(() => {})), /超时/);
    await assert.rejects(() => p.withTotal('never-page', () => new Promise(() => {})), /超时/);
  } finally {
    clearTimeout(keepAlive);
  }
});
