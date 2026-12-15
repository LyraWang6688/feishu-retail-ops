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
});

test('消息通知图片：转发微信走飞书 tt.share image + wx 渠道，先取图转 base64', () => {
  has("channelType: ['system']");
  has("contentType: 'image'");
  has("const JS_API_LIST = ['downloadFile', 'saveImageToPhotosAlbum', 'share']");
  has('jsApiList: JS_API_LIST');
  has('reader.readAsDataURL(blob)');
  has("dataUrl.replace(/^data:[^;]+;base64,/, '')");
  has("typeof win.tt?.share !== 'function'");
  has('请用手机飞书打开');
  has('转发失败：');
});