'use strict';

/**
 * 采购「建议报货」：点下一张货品卡片才重排（2026-12-16 业务负责人确认）。
 *   · 数量变了但还没点下一张卡片 → 不重排（变绿由 syncRow 管，不在这里）
 *   · 点另一张卡片 → 报货数量合计 > 0 的排前，同组稳定
 *   · 只有真有卡片上移才响一次「咻」；没有 AudioContext / 失败静默
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public/workbench');
const load = (rel) => import(pathToFileURL(path.join(PUBLIC, rel)).href);

const makeDraft = (productRecordId) => ({ products: { [productRecordId]: { entries: { 39: 1 } } } });

class FakeParam {
  constructor(log) { this.log = log; }
  setValueAtTime(value, at) { this.log.push(['set', value, at]); }
  exponentialRampToValueAtTime(value, at) { this.log.push(['ramp', value, at]); }
}

class FakeAudioContext {
  static instances = [];
  constructor() { this.currentTime = 0; this.destination = {}; this.ops = []; FakeAudioContext.instances.push(this); }
  createOscillator() {
    const log = this.ops;
    return {
      type: '', frequency: new FakeParam(log), connect() {},
      start(at) { log.push(['start', at]); }, stop(at) { log.push(['stop', at]); }, onended: null,
    };
  }
  createGain() { return { gain: new FakeParam(this.ops), connect() {} }; }
  close() { this.ops.push(['close']); }
}

const setup = async (initial = ['a', 'b', 'c']) => {
  const mod = await load('features/procurement/suggestedMotion.js');
  const { PROCUREMENT_UI: config } = await load('config/procurement.js');
  let order = [...initial];
  const nodes = Object.fromEntries(initial.map((id) => [id, {
    dataset: { prGroup: id },
    _anims: [],
    getBoundingClientRect() { return { top: order.indexOf(id) * 100 }; },
    animate(frames, options) { this._anims.push({ frames, options }); },
  }]));
  const parent = {
    appendChild(node) { order = [...order.filter((id) => id !== node.dataset.prGroup), node.dataset.prGroup]; return node; },
  };
  for (const node of Object.values(nodes)) node.parentElement = parent;
  const panel = { querySelectorAll(selector) { return selector === '[data-pr-group]' ? order.map((id) => nodes[id]) : []; } };
  const listeners = {};
  let capture = false;
  const host = { addEventListener(type, fn, options) { if (type === 'click' && options === true) capture = true; (listeners[type] ||= []).push(fn); } };
  let draft = { products: {} };
  const state = { tab: 'suggested', todayOnly: true, supplierId: '' };
  const body = { groups: initial.map((id) => ({ productRecordId: id, itemNo: id, color: 'c', category: 'x', supplierRecordId: 's' })) };
  const api = mod.installSuggestedMotion({ host, config, state, getDraft: () => draft, getBody: () => body, getPanel: () => panel });
  const click = (id) => { for (const fn of listeners.click || []) fn({ target: { closest: (sel) => sel === '[data-pr-group]' ? nodes[id] : null } }); };
  return { api, mod, config, state, nodes, click, setDraft: (next) => { draft = next; }, get capture() { return capture; }, get order() { return order; } };
};

test('suggestedOrderIds：草稿 >0 的货品排前，同组稳定', async () => {
  const { mod, config, state } = await setup();
  const body = { groups: ['a', 'b', 'c', 'd'].map((id) => ({ productRecordId: id })) };
  const draft = { products: { c: { entries: { 39: 2 } }, a: { entries: { 40: 1 } } } };
  const ids = mod.suggestedOrderIds({ body, draft, state, config });
  assert.deepEqual(ids, ['a', 'c', 'b', 'd']);
  assert.equal(mod.cardMovedUp(['a', 'b', 'c'], ['a', 'b', 'c']), false, '顺序没变不响');
  assert.equal(mod.cardMovedUp(['a', 'b', 'c'], ['b', 'a', 'c']), true, '有上移才响');
});

test('按「点下一张卡前」的草稿重排（捕获阶段）；刚加一双不当场移；布局没变不重复响', async () => {
  const prevWindow = globalThis.window;
  FakeAudioContext.instances = [];
  globalThis.window = { AudioContext: FakeAudioContext };
  try {
    const s = await setup();
    assert.equal(s.capture, true, 'click 必须用捕获阶段（先于数量的 bubble 主处理器）');
    s.click('a'); // 点 a 选卡（还没填数量）
    s.click('b'); // 再选 b：点前草稿 0 → 顺序不动
    s.setDraft(makeDraft('b')); // 模拟这次点击的 bubble 主处理器才给 b 加 1 双
    assert.deepEqual(s.order, ['a', 'b', 'c'], '刚加 1 双不重排（不能把这行改成当场置顶）');
    assert.equal(FakeAudioContext.instances.length, 0);
    s.click('a'); // 选下一张 a：用点前草稿（b=1）重排 → b 置顶
    assert.deepEqual(s.order, ['b', 'a', 'c']);
    assert.ok(s.nodes.b._anims.length > 0, 'b 有上移动画');
    assert.equal(FakeAudioContext.instances.length, 1, '真上移了 → 响一次');
    s.click('a'); // 同一张卡内再点：不重排
    assert.deepEqual(s.order, ['b', 'a', 'c']);
    s.click('c'); // 顺序没变 → 不再响
    assert.equal(FakeAudioContext.instances.length, 1);
    assert.deepEqual(s.nodes.b._anims[0].frames[0], { transform: 'translateY(100px)' });
  } finally {
    globalThis.window = prevWindow;
  }
});

test('讲完下一张卡才点、但没有卡片上移 ⇒ 不响；没有 AudioContext ⇒ 静默', async () => {
  const prevWindow = globalThis.window;
  FakeAudioContext.instances = [];
  globalThis.window = { AudioContext: FakeAudioContext };
  try {
    const s = await setup();
    s.click('a');
    s.click('b');
    assert.deepEqual(s.order, ['a', 'b', 'c']);
    assert.equal(FakeAudioContext.instances.length, 0);
  } finally {
    globalThis.window = prevWindow;
  }
  const s = await setup();
  s.click('a');
  s.setDraft(makeDraft('b'));
  s.click('b');
  assert.deepEqual(s.order, ['b', 'a', 'c'], '无 AudioContext 也要照常重排');
});

test('playSuggestedWhoosh：用 config 的频率/时长画扫频；构造失败返回 false', async () => {
  const { mod, config } = await setup();
  const ok = mod.playSuggestedWhoosh(config, { audioContext: FakeAudioContext });
  assert.equal(ok, true);
  const ctx = FakeAudioContext.instances[FakeAudioContext.instances.length - 1];
  assert.ok(ctx.ops.some(([kind, value]) => kind === 'ramp' && value === config.motion.whoosh.toHz), '终点频率来自 config');
  assert.ok(ctx.ops.some(([kind]) => kind === 'start') && ctx.ops.some(([kind]) => kind === 'stop'));
  assert.equal(mod.playSuggestedWhoosh(config, { audioContext: class { constructor() { throw new Error('no device'); } } }), false);
});
