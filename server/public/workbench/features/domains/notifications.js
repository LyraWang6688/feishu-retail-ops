'use strict';
import { WORKBENCH_NOTIFICATION_TEXTS as T } from '../../config/notifications.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const timeText = (ts) => new Date(Number(ts) || Date.now()).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const shortTime = (ts) => new Date(Number(ts) || Date.now()).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit' });

const LEVEL_COLOR = { info: '#3b82f6', warning: '#f59e0b', error: '#ef4444' };
const JS_API_LIST = ['downloadFile', 'saveImageToPhotosAlbum', 'share'];

/** 飞书 JSAPI：下载图片到临时文件，再存系统相册（网页应用支持）。没有兜底。 */
const loadJssdk = (url) => new Promise((resolve, reject) => {
  if (window.h5sdk) return resolve();
  if (!url) return reject(new Error('当前环境不支持保存到相册'));
  const script = document.createElement('script');
  script.src = url;
  script.onload = () => resolve();
  script.onerror = () => reject(new Error('当前环境不支持保存到相册'));
  document.head.append(script);
  return undefined;
});
const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('保存超时，请重试')), ms)),
]);
const saveImageToAlbum = async (url, downloadUrl = url) => {
  const absolute = new URL(downloadUrl, window.location.origin).href;
  const pageUrl = window.location.href.split('#')[0];
  const response = await fetch('/api/workbench/lark/jsapi-signature?url=' + encodeURIComponent(pageUrl), { credentials: 'same-origin' });
  const signature = await response.json();
  if (!response.ok || !signature?.appId) throw new Error('当前环境不支持保存到相册');
  await withTimeout(loadJssdk(signature.jssdkUrl || ''), 8000);
  await new Promise((resolve, reject) => {
    window.h5sdk.config({
      appId: signature.appId,
      timestamp: signature.timestamp,
      nonceStr: signature.nonceStr,
      signature: signature.signature,
      jsApiList: JS_API_LIST,
    });
    window.h5sdk.ready(() => resolve());
    window.h5sdk.error((error) => reject(new Error(error?.errMsg || '当前环境不支持保存到相册')));
    setTimeout(() => reject(new Error('当前环境不支持保存到相册')), 8000);
  });
  const downloaded = await new Promise((resolve, reject) => {
    window.tt.downloadFile({ url: absolute, success: resolve, fail: reject });
  });
  const filePath = downloaded.tempFilePath || downloaded.filePath;
  if (!filePath) throw new Error('图片下载失败');
  await new Promise((resolve, reject) => {
    window.tt.saveImageToPhotosAlbum({ filePath, success: resolve, fail: reject });
  });
};


/** 取图 → Base64（去掉 data:image/...;base64, 前缀），tt.share 要求纯 Base64。 */
export const imageUrlToShareBase64 = async (url) => {
  const absolute = new URL(url, window.location.origin).href;
  const response = await fetch(absolute, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('图片读取失败');
  const blob = await response.blob();
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(blob);
  });
  return dataUrl.replace(/^data:[^;]+;base64,/, '');
};

/** 飞书 H5 JSAPI tt.share（Android/iOS 飞书 V5.14.0+）：内容为图片、渠道为微信好友。 */
export const shareImageToWeChat = async (url, { h5 } = {}) => {
  const win = h5 || window;
  const ua = win.navigator?.userAgent || '';
  if (/iPad/i.test(ua) || !/Android|iPhone|iPod/i.test(ua)) throw new Error('请用手机飞书打开');
  const pageUrl = win.location.href.split('#')[0];
  const response = await fetch('/api/workbench/lark/jsapi-signature?url=' + encodeURIComponent(pageUrl), { credentials: 'same-origin' });
  const signature = await response.json();
  if (!response.ok || !signature?.appId) throw new Error('当前环境不支持转发');
  await withTimeout(loadJssdk(signature.jssdkUrl || ''), 8000);
  await new Promise((resolve, reject) => {
    win.h5sdk.config({
      appId: signature.appId,
      timestamp: signature.timestamp,
      nonceStr: signature.nonceStr,
      signature: signature.signature,
      jsApiList: JS_API_LIST,
    });
    win.h5sdk.ready(() => resolve());
    win.h5sdk.error((error) => reject(new Error(error?.errMsg || '当前环境不支持转发')));
    setTimeout(() => reject(new Error('当前环境不支持转发')), 8000);
  });
  if (typeof win.tt?.share !== 'function') throw new Error('当前飞书版本不支持转发，请升级飞书');
  const image = await imageUrlToShareBase64(url);
  await new Promise((resolve, reject) => {
    win.tt.share({
      channelType: ['system'],
      contentType: 'image',
      image,
      success: resolve,
      fail: (error) => reject(new Error(error?.errMsg || '转发失败，请重试')),
    });
  });
};
export const createWorkbenchNotificationsModule = () => {
  let host = null;
  let status = 'ok';
  let items = [];
  let unread = 0;
  let superAdmin = false;

  const statusText = () => (status === 'exhausted' ? T.statusExhausted : T.statusOk);

  const render = () => {
    if (!host) return;
    host.innerHTML = `
      <div class="wn-page">
        <div class="wn-status wn-status-${esc(status)}">${esc(statusText())}</div>
        <div class="wn-head">
          <strong>${esc(superAdmin ? T.superAdmin : T.mine)}</strong>
          <button class="btn small" type="button" data-wn-read-all ${unread ? '' : 'disabled'}>${esc(T.markAll)}${unread ? ` (${unread})` : ''}</button>
        </div>
        <div class="wn-list">${items.length ? items.map((item) => `
          <div class="wn-item${item.read ? '' : ' wn-unread'}" data-wn-id="${esc(item.id)}">
            <span class="wn-dot" style="background:${LEVEL_COLOR[item.level] || LEVEL_COLOR.info}"></span>
            <div class="wn-body">
              <div class="wn-title">${esc(item.title)}</div>
              <div class="wn-text">${esc(item.text)}</div>
              ${(item.images || []).length ? `<div class="wn-images">${(item.images || []).map((image, index) => `
                <div class="wn-image">
                  <img src="${esc(image.url)}" alt="${esc(image.name)}" loading="lazy" data-wn-preview="${index}" data-wn-id="${esc(item.id)}" role="button" tabindex="0">
                  <button class="btn small" type="button" data-wn-save="${index}" data-wn-id="${esc(item.id)}">保存到相册</button>
                </div>`).join('')}</div>` : ''}
              <div class="wn-time">${esc(timeText(item.ts))}${item.updatedAt ? ' · ' + esc(item.updateNote || '已更新') + ' ' + esc(shortTime(item.updatedAt)) : ''}</div>
            </div>
          </div>`).join('') : `<div class="wn-empty">${esc(T.empty)}</div>`}</div>
        <p class="wn-save-msg" data-wn-save-msg hidden></p>
      </div>
      <style>
        .wn-page{max-width:820px;margin:0 auto;padding:8px 0}
        .wn-status{padding:10px 14px;border-radius:10px;background:#ecfdf5;color:#065f46;margin-bottom:12px;font-size:14px}
        .wn-status-exhausted{background:#fef2f2;color:#991b1b}
        .wn-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}
        .wn-list{border:1px solid #eee;border-radius:12px;overflow:hidden}
        .wn-item{display:flex;gap:10px;padding:12px 14px;border-bottom:1px solid #f2f2f2;background:#fff}
        .wn-item:last-child{border-bottom:0}
        .wn-unread{background:#f8fafc}
        .wn-dot{width:8px;height:8px;border-radius:50%;margin-top:6px;flex:none}
        .wn-title{font-weight:600;font-size:14px;color:#111}
        .wn-text{font-size:13px;color:#555;margin-top:2px;white-space:pre-wrap}
        .wn-time{font-size:12px;color:#999;margin-top:4px}
        .wn-images{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
        .wn-image{display:flex;flex-direction:column;gap:4px;align-items:flex-start}
        .wn-image img{width:120px;max-height:160px;object-fit:contain;border:1px solid #eee;border-radius:8px;background:#fff}
        .wn-save-msg{font-size:12px;color:#999;margin:6px 0 0}
        .wn-empty{padding:28px;text-align:center;color:#999}
        .wn-image img{cursor:zoom-in}
        .wn-preview{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:16px}
        .wn-preview img{max-width:100%;max-height:72vh;object-fit:contain;background:#fff;border-radius:8px}
        .wn-preview-bar{display:flex;gap:12px;flex-wrap:wrap;justify-content:center}
        .wn-preview-btn{border:0;border-radius:10px;padding:10px 22px;font-size:15px;background:#fff;color:#111;cursor:pointer}
        .wn-preview-btn.primary{background:#1677ff;color:#fff}
        .wn-preview-btn:disabled{opacity:.6}
        .wn-preview-close{position:absolute;top:14px;right:18px;background:rgba(255,255,255,.15);color:#fff;border:0;border-radius:50%;width:38px;height:38px;font-size:22px;cursor:pointer}
        .wn-preview-msg{color:#fff;font-size:13px;min-height:18px;text-align:center}
      </style>`;
    host.querySelectorAll('[data-wn-save]').forEach((button) => {
      button.addEventListener('click', async () => {
        const item = items.find((row) => String(row.id) === String(button.dataset.wnId));
        const image = item?.images?.[Number(button.dataset.wnSave)];
        const message = host.querySelector('[data-wn-save-msg]');
        if (!image?.url) return;
        button.disabled = true;
        const originalText = button.textContent;
        button.textContent = '保存中…';
        let local = button.parentElement?.querySelector('[data-wn-save-local]');
        if (!local && button.parentElement) {
          local = document.createElement('span');
          local.className = 'wn-save-msg';
          local.setAttribute('data-wn-save-local', '');
          button.parentElement.appendChild(local);
        }
        if (local) { local.hidden = true; local.textContent = ''; }
        try {
          await saveImageToAlbum(image.url, image.downloadUrl || image.url);
          button.textContent = '已保存到相册';
          if (local) { local.hidden = false; local.textContent = '已保存'; }
        } catch (error) {
          button.textContent = originalText;
          const detail = String(error?.errMsg || error?.message || error || '未知错误');
          if (local) { local.hidden = false; local.textContent = '保存失败：' + detail; }
          if (message) { message.hidden = false; message.textContent = '保存失败：' + detail; }
        } finally {
          button.disabled = false;
        }
      });
    });
    const openPreview = (itemId, imageIndex) => {
      const item = items.find((row) => String(row.id) === String(itemId));
      const image = item?.images?.[Number(imageIndex)];
      if (!image?.url) return;
      host.querySelector('[data-wn-preview-modal]')?.remove();
      const modal = document.createElement('div');
      modal.className = 'wn-preview';
      modal.setAttribute('data-wn-preview-modal', '');
      modal.innerHTML = `
        <button class="wn-preview-close" type="button" aria-label="关闭" data-wn-preview-close>×</button>
        <img src="${esc(image.url)}" alt="${esc(image.name)}">
        <div class="wn-preview-bar">
          <button class="wn-preview-btn" type="button" data-wn-preview-save>保存到相册</button>
          <button class="wn-preview-btn primary" type="button" data-wn-preview-share>转发微信</button>
        </div>
        <div class="wn-preview-msg" data-wn-preview-msg></div>`;
      modal.addEventListener('click', (event) => { if (event.target === modal) modal.remove(); });
      modal.querySelector('[data-wn-preview-close]')?.addEventListener('click', () => modal.remove());
      const msg = modal.querySelector('[data-wn-preview-msg]');
      const say = (text) => { if (msg) msg.textContent = text; };
      const saveBtn = modal.querySelector('[data-wn-preview-save]');
      saveBtn?.addEventListener('click', async () => {
        saveBtn.disabled = true; saveBtn.textContent = '保存中…'; say('');
        try { await saveImageToAlbum(image.url, image.downloadUrl || image.url); saveBtn.textContent = '已保存到相册'; say('已保存'); }
        catch (error) { saveBtn.disabled = false; saveBtn.textContent = '保存到相册'; say('保存失败：' + String(error?.errMsg || error?.message || error)); }
      });
      const shareBtn = modal.querySelector('[data-wn-preview-share]');
      shareBtn?.addEventListener('click', async () => {
        shareBtn.disabled = true; shareBtn.textContent = '转发中…'; say('');
        try { await shareImageToWeChat(image.url); shareBtn.textContent = '转发微信'; say('已打开系统分享，请选择微信'); }
        catch (error) { shareBtn.textContent = '转发微信'; say('转发失败：' + String(error?.errMsg || error?.message || error)); }
        finally { shareBtn.disabled = false; }
      });
      host.appendChild(modal);
    };
    host.querySelectorAll('[data-wn-preview]').forEach((img) => {
      img.addEventListener('click', () => openPreview(img.dataset.wnId, img.dataset.wnPreview));
      img.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') openPreview(img.dataset.wnId, img.dataset.wnPreview); });
    });
    host.querySelector('[data-wn-read-all]')?.addEventListener('click', async () => {
      try {
        await fetch('/api/workbench/notifications/read', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ all: true }) });
        await load();
        window.dispatchEvent(new Event('workbench:notifications-changed'));
      } catch (_) { /* 失败保持原样，下一次刷新再试 */ }
    });
  };

  const load = async () => {
    try {
      const response = await fetch('/api/workbench/notifications?limit=100', { credentials: 'same-origin' });
      const body = await response.json();
      if (!response.ok || body?.success !== true) throw new Error(T.loadFailed);
      superAdmin = body.superAdmin === true;
      unread = Number(body.unread) || 0;
      items = (body.items || []).map((item) => ({ ...item, read: Array.isArray(item.readBy) && item.readBy.length > 0 }));
      const recent = Date.now() - 15 * 60 * 1000;
      status = items.some((item) => item.level === 'error' && /额度/.test(item.title) && Number(item.ts) >= recent) ? 'exhausted' : 'ok';
    } catch (_) {
      items = [];
      unread = 0;
    }
    render();
  };

  return {
    mount(element) {
      host = element;
      host.innerHTML = `<div class="wn-page">${esc(T.loading)}</div>`;
      void load();
    },
  };
};