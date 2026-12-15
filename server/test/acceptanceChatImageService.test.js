'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAcceptanceChatImageService, parseImageMessage } = require('../src/services/acceptanceChatImageService');

const img = (id) => ({ message_id: id, msg_type: 'image', body: { content: JSON.stringify({ image_key: `img_${id}` }) }, create_time: '1765000000000' });
const jsonResponse = (body) => ({ ok: true, json: async () => body, headers: { get: () => 'application/json' } });

test('聊天图片列表：最多只取最近 5 张，按页继续直到够 5 张就停', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) return jsonResponse({ code: 0, data: { has_more: true, page_token: 'p2', items: [
      { message_id: 't1', msg_type: 'text', body: { content: '{}' } },
      img('a'), img('b'), { ...img('deleted'), deleted: true }, img('c'),
    ] } });
    return jsonResponse({ code: 0, data: { has_more: true, page_token: 'p3', items: [img('d'), img('e'), img('f')] } });
  };
  const service = createAcceptanceChatImageService({ fetchImpl, getToken: async () => 'u-token' });
  const result = await service.listRecentImages({ openId: 'ou_1', chatId: 'oc_chat_1' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.images.map((x) => x.fileKey), ['img_a', 'img_b', 'img_c', 'img_d', 'img_e']);
  assert.equal(calls.length, 2, '够了 5 张就不再往下翻');
  const q1 = new URL(calls[0].url).searchParams;
  assert.equal(q1.get('container_id_type'), 'chat');
  assert.equal(q1.get('container_id'), 'oc_chat_1');
  assert.equal(q1.get('sort_type'), 'ByCreateTimeDesc');
  assert.equal(q1.get('page_size'), '50');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer u-token');
  assert.equal(new URL(calls[1].url).searchParams.get('page_token'), 'p2');
});

test('聊天图片列表：一直没图也最多翻 5 页，不会翻遍整个聊天', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return jsonResponse({ code: 0, data: { has_more: true, page_token: `p${calls + 1}`, items: [{ message_id: 'x', msg_type: 'text' }] } }); };
  const service = createAcceptanceChatImageService({ fetchImpl, getToken: async () => 'tok' });
  const result = await service.listRecentImages({ openId: 'ou_1', chatId: 'oc_chat_1' });
  assert.equal(result.ok, true);
  assert.equal(result.images.length, 0);
  assert.equal(calls, 5);
});

test('聊天图片列表：没 token / 缺权限 → auth_required，前端可重新授权', async () => {
  const noToken = createAcceptanceChatImageService({ getToken: async () => '', fetchImpl: async () => { throw new Error('不该请求'); } });
  assert.equal((await noToken.listRecentImages({ openId: 'ou_1', chatId: 'oc_chat_1' })).reason, 'auth_required');

  const denied = createAcceptanceChatImageService({
    getToken: async () => 'tok',
    fetchImpl: async () => jsonResponse({ code: 99991679, msg: 'missing scope im:message:readonly' }),
  });
  const result = await denied.listRecentImages({ openId: 'ou_1', chatId: 'oc_chat_1' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'auth_required');
});

test('聊天图片列表：非法 chatId 400 语义直接拦，不调接口', async () => {
  let called = false;
  const service = createAcceptanceChatImageService({ getToken: async () => 'tok', fetchImpl: async () => { called = true; } });
  const result = await service.listRecentImages({ openId: 'ou_1', chatId: '../../etc' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid_chat');
  assert.equal(called, false);
});

test('聊天图片资源：用用户 token 调资源接口，返回图片 buffer + content-type', async () => {
  let called = null;
  const fetchImpl = async (url, options) => {
    called = { url, options };
    return { ok: true, headers: { get: (k) => k.toLowerCase() === 'content-type' ? 'image/jpeg; charset=utf-8' : '' }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  };
  const service = createAcceptanceChatImageService({ fetchImpl, getToken: async () => 'u-token' });
  const result = await service.getImage({ openId: 'ou_1', messageId: 'om_1', fileKey: 'img_1' });
  assert.equal(result.ok, true);
  assert.equal(result.contentType, 'image/jpeg');
  assert.deepEqual([...result.buffer], [1, 2, 3]);
  assert.equal(called.options.headers.Authorization, 'Bearer u-token');
  assert.match(called.url, /\/im\/v1\/messages\/om_1\/resources\/img_1\?type=image$/);
});

test('解析图片消息：只认 image、读 image_key、忽略已撤回', () => {
  assert.deepEqual(parseImageMessage(img('a')), { messageId: 'a', fileKey: 'img_a', createTime: 1765000000000 });
  assert.equal(parseImageMessage({ ...img('a'), deleted: true }), null);
  assert.equal(parseImageMessage({ ...img('a'), msg_type: 'text' }), null);
});
