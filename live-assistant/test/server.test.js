'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { buildApp } = require('../src/server');

const INGEST = 'ingest-test-token';
const VIEW = 'view-test-token';

function makeFixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-assistant-srv-'));
  const mirrorDir = path.join(tmp, 'mirror');
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(mirrorDir, { recursive: true });
  const mirror = {
    updated_at: 1798519280724,
    rows: {
      recP1: { fields: {
        '货号': '8035', '编号': [{ text: '8035|黑色|男' }], '品类': [{ text: '休闲棉鞋' }], '类别': '男',
        '颜色': [{ text: '黑色' }], '单价': '219', '主推人群': [{ text_arr: ['30-45岁商务男士'] }],
        '主推场景': [{ text_arr: ['上班通勤'] }], '核心卖点': [{ text_arr: ['保暖御寒'] }],
        '当季': [{ text: '是' }], '下架': false, '库存情况': '39×1｜40×2',
      } },
      recP2: { fields: {
        '货号': 'A1', '编号': [{ text: 'A1|米色|女' }], '品类': [{ text: '单鞋' }], '类别': '女',
        '颜色': [{ text: '米色' }], '单价': '159', '主推人群': [], '主推场景': [], '核心卖点': [],
        '当季': [{ text: '是' }], '下架': null, '库存情况': '37×1',
      } },
      recP3: { fields: { '货号': 'X', '当季': [{ text: '是' }], '下架': true, '单价': '99', '库存情况': '40×1' } },
    },
  };
  fs.writeFileSync(path.join(mirrorDir, 'product.json'), JSON.stringify(mirror));
  return {
    tmp, mirrorDir, dataDir,
    app: buildApp({
      skipDotEnv: true, host: '127.0.0.1', port: 0,
      mirrorDir, dataDir, publicDir: path.join(__dirname, '..', 'public'),
      ingestToken: INGEST, viewToken: VIEW, anchorSecUids: 'secAnchor',
      profiles: [{
        '用户标识': 'sec-1', '昵称': '小苏', '首次出现': '2026-12-26 20:09:02', '最近出现': '2026-12-26 20:09:02',
        '出现场次数': 1, '评论总次数': 1, '最近场次': '20261226晚上场直播间',
        '历史需求摘要': '12-26：有长靴吗', '需求标签': ['款式品类'], '依据评论ID': ['review:1'],
        '主页链接': 'https://www.douyin.com/user/sec-1', '身份可信度': 'secUid稳定', '需求更新时间': '2026-12-26 20:09:02',
      }],
      comments: [{
        '事件ID': 'review:1', '用户标识': 'sec-1', '昵称': '小苏', '评论内容': '有长靴吗',
        '评论时间': '2026-12-26 20:09:02', '发言者': '观众', '类别': ['款式品类'], '直播场次': '20261226晚上场直播间',
      }],
    }),
  };
}

let fixture;
let base;

test.before(async () => {
  fixture = makeFixture();
  const address = await fixture.app.listen();
  base = 'http://127.0.0.1:' + address.port;
});

test.after(async () => {
  await fixture.app.close();
});

function postEvents(events, headers = {}) {
  return fetch(base + '/api/events', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json', 'X-Live-Token': INGEST }, headers),
    body: JSON.stringify({ events }),
  });
}

test('GET /health：返回快照数、观众档案数、事件数', async () => {
  const res = await fetch(base + '/health');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'live-assistant');
  assert.equal(body.snapshot.count, 2);
  assert.equal(body.audience, 1);
  assert.ok(fs.existsSync(path.join(fixture.dataDir, 'productSnapshot.json')), '应物化 productSnapshot.json');
});

test('GET /hint：token 正确才返回手机提示页；页面不含 token 值', async () => {
  const noToken = await fetch(base + '/hint');
  assert.equal(noToken.status, 401);
  const wrong = await fetch(base + '/hint?token=wrong');
  assert.equal(wrong.status, 401);
  const ok = await fetch(base + '/hint?token=' + VIEW);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /text\/html/);
  const html = await ok.text();
  assert.ok(html.includes('直播私密提示'));
  assert.ok(html.includes('不自动发公屏'));
  assert.equal(html.includes(VIEW), false, '页面 HTML 不得硬编码 token');
});

test('GET /api/hints：token 校验 + 初始为空', async () => {
  assert.equal((await fetch(base + '/api/hints')).status, 401);
  const res = await fetch(base + '/api/hints?token=' + VIEW);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.items, []);
});

test('POST /api/events：token、Origin、JSON 校验', async () => {
  const event = { msgId: 'm-auth', userId: 'sec-1', nickname: '小苏', content: '有40码的男鞋吗', t: Date.now() };
  assert.equal((await fetch(base + '/api/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events: [event] }),
  })).status, 401);
  assert.equal((await fetch(base + '/api/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Live-Token': 'wrong' }, body: JSON.stringify({ events: [event] }),
  })).status, 401);
  // 非白名单 Origin 拒绝
  assert.equal((await postEvents([event], { Origin: 'https://evil.example' })).status, 403);
  // 空 events 400
  assert.equal((await postEvents([])).status, 400);
});

test('POST /api/events：按 msgId 去重、按 secUid 匹配档案、推荐来自快照', async () => {
  const event = { msgId: 'm-1', userId: 'sec-1', nickname: '小苏', content: '有40码的男鞋吗', t: '2026-12-29 20:10:00' };
  const first = await postEvents([event], { Origin: 'https://eos.douyin.com' });
  assert.equal(first.status, 200);
  assert.match(first.headers.get('access-control-allow-origin'), /eos\.douyin\.com/);
  const firstBody = await first.json();
  assert.equal(firstBody.accepted, 1);
  assert.equal(firstBody.deduped, 0);
  // 重复 msgId 不再写入
  const second = await postEvents([event]);
  const secondBody = await second.json();
  assert.equal(secondBody.accepted, 0);
  assert.equal(secondBody.deduped, 1);

  const res = await fetch(base + '/api/hints?token=' + VIEW);
  const body = await res.json();
  const hint = body.items.find((item) => item.id === 'm-1');
  assert.ok(hint, '应能查到 m-1 的提示');
  assert.equal(hint.audience.secUid, 'sec-1');
  assert.equal(hint.audience.summary, '12-26：有长靴吗');
  assert.deepEqual(hint.need.sizes, ['40']);
  assert.equal(hint.need.gender, '男');
  assert.equal(hint.candidates.length, 1);
  const cand = hint.candidates[0];
  assert.equal(cand.product_id, 'recP1');
  assert.equal(cand['货号'], '8035');
  assert.equal(cand['单价'], 219);
  assert.equal(cand['库存说明'], '39×1｜40×2');
  assert.ok(cand.matchedReasons.some((r) => r.includes('尺码40有货')));
  assert.ok(hint.suggestedReply.includes('货号8035'));
  assert.ok(hint.suggestedReply.includes('¥219'));
  assert.ok(hint.reminders.some((r) => r.includes('不会自动发送到公屏')));
});

test('无 secUid 的评论不匹配档案；主播账号的回复只存档、不生成提示', async () => {
  assert.equal((await postEvents([{ msgId: 'm-anon', u: '路人', c: '有40码吗', t: Date.now() }])).status, 200);
  const anchor = await postEvents([{ msgId: 'm-anchor', userId: 'secAnchor', nickname: '主播', content: '有货的', t: Date.now() }]);
  const anchorBody = await anchor.json();
  assert.equal(anchorBody.accepted, 1);
  assert.equal(anchorBody.anchors, 1);
  const body = await (await fetch(base + '/api/hints?token=' + VIEW)).json();
  const anon = body.items.find((item) => item.id === 'm-anon');
  assert.ok(anon);
  assert.equal(anon.audience, null);
  assert.equal(anon.identity.reliable, false);
  assert.ok(anon.reminders.some((r) => r.includes('没有 secUid')));
  assert.equal(body.items.some((item) => item.id === 'm-anchor'), false, '主播回复不应出现在提示列表');
});

test('客户端不需要的坏事件被忽略', async () => {
  const res = await postEvents([{ msgId: 'm-empty', c: '' }, { msgId: 'm-ok', c: '在吗', t: Date.now() }]);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.accepted, 1);
  assert.equal(body.ignored, 1);
});

test('GET /api/stream：SSE 推送新提示（event: hint）', async () => {
  assert.equal((await fetch(base + '/api/stream')).status, 401);
  const stream = await new Promise((resolve, reject) => {
    const req = http.get(base + '/api/stream?token=' + VIEW, (res) => resolve({ req, res }));
    req.on('error', reject);
  });
  assert.equal(stream.res.statusCode, 200);
  assert.match(stream.res.headers['content-type'], /text\/event-stream/);
  let buffer = '';
  stream.res.setEncoding('utf8');
  stream.res.on('data', (chunk) => { buffer += chunk; });
  const waitFor = (needle, ms) => new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (buffer.includes(needle)) { clearInterval(timer); resolve(); return; }
      if (Date.now() - start > ms) { clearInterval(timer); reject(new Error('timeout waiting for ' + needle + '; got ' + buffer.slice(0, 300))); }
    }, 20);
  });
  await waitFor('event: hello', 2000);
  const res = await postEvents([{ msgId: 'm-sse', userId: 'sec-1', nickname: '小苏', content: '有37码的女单鞋吗', t: Date.now() }]);
  assert.equal(res.status, 200);
  await waitFor('event: hint', 3000);
  assert.ok(buffer.includes('m-sse'));
  assert.ok(buffer.includes('recP2'));
  stream.req.destroy();
});
