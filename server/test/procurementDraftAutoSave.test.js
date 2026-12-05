'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PUBLIC = path.join(__dirname, '..', 'public', 'workbench');
const load = (rel) => import(pathToFileURL(path.join(PUBLIC, rel)).href);
const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve));

const fakeClock = () => {
  let now = 0;
  const timers = [];
  return {
    now: () => now,
    setTimeoutFn: (fn, ms) => {
      const timer = { fn, at: now + Number(ms || 0), cancelled: false };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: (timer) => { if (timer) timer.cancelled = true; },
    advance: async (ms) => {
      now += ms;
      const ready = timers.filter((timer) => !timer.cancelled && timer.at <= now).sort((a, b) => a.at - b.at);
      for (const timer of ready) {
        if (timer.cancelled) continue;
        timer.cancelled = true;
        timer.fn();
        await flushMicrotasks();
      }
    },
    pending: () => timers.filter((timer) => !timer.cancelled).length,
  };
};

test('草稿版本：前端 storage.version 与后端 snapshotVersion 对齐', async () => {
  const config = (await load('config/procurement.js')).PROCUREMENT_UI;
  const { PROCUREMENT_DRAFT } = require('../src/config/procurementDraft');
  assert.equal(config.storage.version, 3);
  assert.equal(PROCUREMENT_DRAFT.snapshotVersion, config.storage.version);
});

test('autoSave：停止输入 1 秒后才保存，连续改动只发一次', async () => {
  const { createAutoSave } = await load('core/autoSave.js');
  const clock = fakeClock();
  const calls = [];
  const save = async (snapshot) => { calls.push(snapshot); return { savedAt: '2026-12-05T08:00:00.000Z' }; };
  const auto = createAutoSave({
    snapshot: () => ({ version: 3, products: { a: { entries: { 39: 1 } } } }),
    save,
    debounceMs: 1000,
    maxWaitMs: 5000,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    listen: false,
  });
  auto.schedule();
  await clock.advance(500);
  auto.schedule();
  await clock.advance(500);
  assert.equal(calls.length, 0);
  await clock.advance(500);
  await flushMicrotasks();
  assert.equal(calls.length, 1);
});

test('autoSave：连续操作最多 5 秒必存一次', async () => {
  const { createAutoSave } = await load('core/autoSave.js');
  const clock = fakeClock();
  const calls = [];
  const auto = createAutoSave({
    snapshot: () => ({ version: 3, products: { a: { entries: { 39: 1 } } } }),
    save: async (snapshot) => { calls.push(snapshot); return { savedAt: '2026-12-05T08:00:00.000Z' }; },
    debounceMs: 1000,
    maxWaitMs: 5000,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    listen: false,
  });
  for (let index = 0; index < 5; index += 1) {
    auto.schedule();
    await clock.advance(1000);
  }
  await flushMicrotasks();
  assert.equal(calls.length, 1);
});

test('autoSave：单飞 + 在飞期间的改动只补存一次；hash 相同跳过', async () => {
  const { createAutoSave } = await load('core/autoSave.js');
  const clock = fakeClock();
  let resolveFirst;
  const calls = [];
  let snapshotValue = { version: 3, products: { a: { entries: { 39: 1 } } } };
  const auto = createAutoSave({
    snapshot: () => snapshotValue,
    save: async (snapshot) => {
      calls.push(snapshot);
      if (calls.length === 1) return new Promise((resolve) => { resolveFirst = resolve; });
      return { savedAt: '2026-12-05T08:00:00.000Z' };
    },
    debounceMs: 0,
    maxWaitMs: 5000,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    listen: false,
  });
  auto.schedule();
  await clock.advance(0);
  assert.equal(calls.length, 1);
  assert.equal(calls.length, 1, '同一时间只有一个在飞');
  snapshotValue = { version: 3, products: { a: { entries: { 39: 2 } } } };
  auto.schedule();
  resolveFirst({ savedAt: '2026-12-05T08:00:00.000Z' });
  await flushMicrotasks();
  await clock.advance(0);
  await flushMicrotasks();
  assert.equal(calls.length, 2);
  auto.schedule();
  await clock.advance(1000);
  assert.equal(calls.length, 2, '内容没变不发');
  auto.dispose();
});

test('autoSave：flush 等待在飞请求，keepalive 透传；cancel 清掉定时器', async () => {
  const { createAutoSave } = await load('core/autoSave.js');
  const clock = fakeClock();
  let resolveSave;
  const options = [];
  const auto = createAutoSave({
    snapshot: () => ({ version: 3, products: { a: { entries: { 39: 1 } } } }),
    save: async (_snapshot, opts) => {
      options.push(opts);
      return new Promise((resolve) => { resolveSave = resolve; });
    },
    debounceMs: 1000,
    maxWaitMs: 5000,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    listen: false,
  });
  auto.schedule();
  await clock.advance(1000);
  const flushed = auto.flush({ keepalive: true, force: true, retryOnError: false });
  assert.equal(options.length, 1);
  resolveSave({ savedAt: '2026-12-05T08:00:00.000Z' });
  await flushed;
  // 在飞请求已经保存当前内容 ⇒ flush 不重复发；再来一次空闲时的 keepalive 才验证选项。
  const keepaliveFlush = auto.flush({ keepalive: true, force: true, retryOnError: false });
  assert.equal(options.length, 2);
  assert.equal(options[1].keepalive, true);
  resolveSave({ savedAt: '2026-12-05T08:00:01.000Z' });
  await keepaliveFlush;
  auto.cancel();
  await clock.advance(5000);
  assert.equal(options.length, 2);
  auto.dispose();
});

test('恢复：服务端 v2 不恢复且删除；本地 dirty 优先；服务端更新优先', async () => {
  const { restoreProcurementDraft } = await load('features/procurement/draftController.js');
  const config = (await load('config/procurement.js')).PROCUREMENT_UI;
  const serverV2 = { version: 2, submitKey: 'old', products: { recOld: { productRecordId: 'recOld', entries: { 36: 1 } } }, customSizes: {} };
  let local = null; let deleted = 0;
  const store = {
    load: () => local,
    save: (value) => { local = value; return value; },
    ensure: () => ({ version: 3, submitKey: 'empty', products: {}, customSizes: {} }),
  };
  const apiV2 = { loadDraft: async () => ({ draft: { savedAt: '2026-12-05T08:00:00.000Z', snapshot: serverV2 } }), deleteDraft: async () => { deleted += 1; } };
  const rejected = await restoreProcurementDraft({ store, api: apiV2, config });
  assert.deepEqual(rejected.products, {});
  assert.equal(deleted, 1);

  local = { version: 3, dirty: true, savedAt: '2026-12-05T07:00:00.000Z', products: { recLocal: { productRecordId: 'recLocal', entries: { 40: 2 } } }, customSizes: {} };
  const serverNewer = { draft: { savedAt: '2026-12-05T08:00:00.000Z', snapshot: { version: 3, submitKey: 'server', products: { recServer: { productRecordId: 'recServer', entries: { 41: 1 } } }, customSizes: {} } } };
  const localWins = await restoreProcurementDraft({ store, api: { loadDraft: async () => serverNewer, deleteDraft: async () => {} }, config });
  assert.deepEqual(Object.keys(localWins.products), ['recLocal']);

  local = { ...local, dirty: false };
  const serverWins = await restoreProcurementDraft({ store, api: { loadDraft: async () => serverNewer, deleteDraft: async () => {} }, config });
  assert.deepEqual(Object.keys(serverWins.products), ['recServer']);
});

test('手动保存：走同一份 snapshot，成功后清 dirty、恢复按钮', async () => {
  const { createProcurementDraftAutoSave } = await load('features/procurement/draftController.js');
  const config = (await load('config/procurement.js')).PROCUREMENT_UI;
  const button = { disabled: false, textContent: config.texts.saveDraft };
  const status = { textContent: '', dataset: {} };
  const host = { querySelector: (selector) => (selector === '[data-pr-save]' ? button : (selector === '[data-pr-draft-status]' ? status : null)) };
  let draft = { version: 3, submitKey: 'sk', dirty: true, products: { a: { productRecordId: 'a', entries: { 39: 2 } } }, customSizes: {} };
  const store = { save: (value) => { draft = value; return value; } };
  const calls = [];
  const api = { saveDraft: async (snapshot) => { calls.push(snapshot); return { draft: { savedAt: '2026-12-05T08:00:00.000Z', version: 3 } }; }, deleteDraft: async () => {} };
  const sync = createProcurementDraftAutoSave({ host, store, api, config, getDraft: () => draft, setDraft: (value) => { draft = value; } });
  const result = await sync.manualSave();
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].version, 3);
  assert.equal(draft.dirty, false);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, config.texts.saveDraft);
  sync.dispose();
});
