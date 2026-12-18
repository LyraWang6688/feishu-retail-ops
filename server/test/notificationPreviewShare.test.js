'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../public/workbench/features/domains/notifications.js'), 'utf8');
const has = (text) => assert.ok(src.includes(text), '源码缺少：' + text);

test('消息通知图片：缩略图可点开全屏预览，含保存/转发按钮', () => {
  has('data-wn-preview=');
  has('data-wn-preview-modal');
  has('data-wn-preview-save');
  has('data-wn-preview-share');
  has('event.target === modal) modal.remove()');
  assert.equal(src.includes('data-wn-save='), false, '卡片上不再有内联保存按钮');
});

test('消息通知图片：转发供应商走飞书 tt.share image + system 渠道，先取图转 base64', () => {
  has("channelType: ['system']");
  has("contentType: 'image'");
  has("const JS_API_LIST = ['downloadFile', 'saveImageToPhotosAlbum', 'share']");
  has('jsApiList: JS_API_LIST');
  has('reader.readAsDataURL(blob)');
  has("dataUrl.replace(/^data:[^;]+;base64,/, '')");
  has("typeof win.tt?.share !== 'function'");
  has('请用手机飞书打开');
  has('转发失败：');
  has('>转发供应商</button>');
  has("shareBtn.textContent = '转发供应商'");
  has('请选择微信 / 企业微信发送给供应商');
  assert.equal(src.includes('转发微信'), false, '按钮/提示不再写死微信');
});

test('图片保存：原生 downloadFile 用带短时签名的下载地址（不带登录 cookie 也能取到图）', () => {
  has('downloadUrl');
  has("await saveImageToAlbum(image.url, image.downloadUrl || image.url)");
  const route = require('../src/routes/workbench/notifications');
  const old = process.env.LARK_WEB_SESSION_SECRET;
  process.env.LARK_WEB_SESSION_SECRET = 'test-secret';
  try {
    const token = route.issueImageDownloadToken('276', '0');
    assert.ok(token);
    assert.equal(route.verifyImageDownloadToken('276', '0', token), true);
    assert.equal(route.verifyImageDownloadToken('276', '1', token), false);
    assert.equal(route.verifyImageDownloadToken('276', '0', 'bad'), false);
  } finally {
    if (old === undefined) delete process.env.LARK_WEB_SESSION_SECRET; else process.env.LARK_WEB_SESSION_SECRET = old;
  }
});