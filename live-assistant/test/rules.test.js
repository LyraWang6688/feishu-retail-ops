'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  extractSizes, extractGender, extractBudget, buildNeed, recommend, buildHint,
} = require('../src/rules');

const PRODUCTS = [
  {
    product_id: 'recP1', '货号': '8035', '编号': '8035|黑色|男', '品类': '休闲棉鞋', '类别': '男', '颜色': '黑色', '单价': 219,
    '主推人群': ['30-45岁商务男士'], '主推场景': ['上班通勤'], '核心卖点': ['保暖御寒', '防滑耐磨'],
    '库存说明': '39×1｜40×2｜41×1', '快照更新时间': '2026-12-29T12:41:20+08:00',
  },
  {
    product_id: 'recP2', '货号': 'A1', '编号': 'A1|米色|女', '品类': '单鞋', '类别': '女', '颜色': '米色', '单价': 159,
    '主推人群': ['26-35岁职场女性'], '主推场景': ['婚礼宴会', '参加婚宴'], '核心卖点': ['软底舒适', '防滑耐磨'],
    '库存说明': '37×1｜38×1', '快照更新时间': '2026-12-29T12:41:20+08:00',
  },
  {
    product_id: 'recP3', '货号': 'B2', '编号': 'B2|黑色|女', '品类': '棉鞋', '类别': '女', '颜色': '黑色', '单价': 99,
    '主推人群': [], '主推场景': ['上班通勤'], '核心卖点': ['轻便耐穿'],
    '库存说明': '38×1', '快照更新时间': '2026-12-29T12:41:20+08:00',
  },
  {
    product_id: 'recP4', '货号': 'C3', '编号': 'C3|棕色|男', '品类': '单鞋', '类别': '男', '颜色': '棕色', '单价': 350,
    '主推人群': [], '主推场景': ['商务场合'], '核心卖点': ['头层牛皮'],
    '库存说明': '42×1', '快照更新时间': '2026-12-29T12:41:20+08:00',
  },
];

test('尺码提取：码/号、穿X的、列表写法；不把价格/年龄当尺码', () => {
  assert.deepEqual(extractSizes('有40码吗'), ['40']);
  assert.deepEqual(extractSizes('穿37的'), ['37']);
  assert.deepEqual(extractSizes('38、39码有吗'), ['38', '39']);
  assert.deepEqual(extractSizes('200块钱的鞋'), []);
  assert.deepEqual(extractSizes('40岁能穿吗'), []);
});

test('性别/类别：老公→男、妈妈→女、男女同款不硬判', () => {
  assert.equal(extractGender('给老公买一双'), '男');
  assert.equal(extractGender('给妈妈买一双'), '女');
  assert.equal(extractGender('男女同款有吗'), null);
});

test('预算提取：200以内、100多、预算300', () => {
  assert.equal(extractBudget('200以内'), 200);
  assert.equal(extractBudget('100多的'), 199);
  assert.equal(extractBudget('预算300'), 300);
});

test('推荐：40码男鞋只推有40码库存的男款；价格/库存与快照逐字一致', () => {
  const need = buildNeed('有40码的男鞋吗', PRODUCTS);
  assert.deepEqual(need.sizes, ['40']);
  assert.equal(need.gender, '男');
  const rec = recommend(PRODUCTS, need);
  assert.equal(rec.noMatchReason, null);
  assert.deepEqual(rec.candidates.map((c) => c.product_id), ['recP1']);
  const c = rec.candidates[0];
  assert.equal(c['单价'], 219);
  assert.equal(c['库存说明'], '39×1｜40×2｜41×1');
  assert.ok(c.matchedReasons.some((r) => r.includes('尺码40有货')));
});

test('推荐：女鞋要40码但只有37/38/39 → 明确说没有，不硬推', () => {
  const need = buildNeed('女鞋有40码吗', PRODUCTS);
  const rec = recommend(PRODUCTS, need);
  assert.deepEqual(rec.candidates, []);
  assert.ok(rec.noMatchReason.includes('没有符合条件'));
});

test('推荐：商品库没有的款式（马丁靴）明确说没有对应货品', () => {
  const need = buildNeed('有马丁靴吗', PRODUCTS);
  assert.deepEqual(need.styleTerms, ['马丁靴']);
  const rec = recommend(PRODUCTS, need);
  assert.deepEqual(rec.candidates, []);
  assert.ok(rec.noMatchReason.includes('马丁靴'));
});

test('推荐：预算过滤（200以内的女鞋）', () => {
  const need = buildNeed('200以内的女鞋', PRODUCTS);
  assert.equal(need.budgetMax, 200);
  const rec = recommend(PRODUCTS, need);
  assert.deepEqual(rec.candidates.map((c) => c['货号']), ['B2', 'A1']);
  assert.ok(rec.candidates.every((c) => c['单价'] <= 200 && c['类别'] === '女'));
});

test('推荐：场景/卖点（婚礼单鞋、给妈妈软底鞋）按标签命中过滤', () => {
  const wedding = recommend(PRODUCTS, buildNeed('参加婚礼穿的单鞋', PRODUCTS));
  assert.deepEqual(wedding.candidates.map((c) => c.product_id), ['recP2']);
  const mom = recommend(PRODUCTS, buildNeed('给妈妈买的软底鞋', PRODUCTS));
  assert.deepEqual(mom.candidates.map((c) => c.product_id), ['recP2']);
});

test('推荐：没有具体选货条件（如“主播好”）不乱推', () => {
  const rec = recommend(PRODUCTS, buildNeed('主播好', PRODUCTS));
  assert.deepEqual(rec.candidates, []);
  assert.ok(rec.noMatchReason.includes('未识别到具体选货条件'));
});

test('buildHint：私密提示含档案、本次需求、候选与话术；无 secUid 不认老客', () => {
  const event = {
    eventId: 'evt-1', msgId: 'evt-1', secUid: 'sec-1', nickname: '小苏', content: '有40码的男鞋吗',
    time: '2026-12-29T20:10:00+08:00', timeMs: 1798555800000, src: 'test', speaker: '观众', seq: 1,
  };
  const audience = {
    secUid: 'sec-1', nickname: '小苏', summary: '12-26：有长靴吗', needTags: ['款式品类'],
    sessionCount: 1, commentCount: 1, lastSession: '20261226晚上场直播间', homepage: 'https://www.douyin.com/user/sec-1',
  };
  const hint = buildHint({
    event, audience, history: [{ content: '有长靴吗', time: '2026-12-26T20:09:02+08:00' }],
    products: PRODUCTS, snapshotUpdatedAt: '2026-12-29T12:41:20+08:00',
  });
  assert.equal(hint.audience.secUid, 'sec-1');
  assert.equal(hint.identity.reliable, true);
  assert.deepEqual(hint.need.sizes, ['40']);
  assert.equal(hint.candidates[0]['货号'], '8035');
  assert.ok(hint.suggestedReply.includes('8035'));
  assert.ok(hint.suggestedReply.includes('¥219'));
  assert.ok(hint.suggestedReply.includes('40×2'));
  assert.ok(hint.reminders.some((r) => r.includes('不会自动发送到公屏')));
  assert.equal(hint.snapshotUpdatedAt, '2026-12-29T12:41:20+08:00');

  const anonymous = buildHint({
    event: Object.assign({}, event, { secUid: null, eventId: 'evt-2' }),
    audience: null, products: PRODUCTS, snapshotUpdatedAt: '2026-12-29T12:41:20+08:00',
  });
  assert.equal(anonymous.audience, null);
  assert.equal(anonymous.identity.reliable, false);
  assert.ok(anonymous.reminders.some((r) => r.includes('没有 secUid')));
});
