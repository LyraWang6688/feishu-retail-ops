'use strict';
import { WORKBENCH_NOTIFICATION_TEXTS as T } from '../../config/notifications.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const timeText = (ts) => new Date(Number(ts) || Date.now()).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const shortTime = (ts) => new Date(Number(ts) || Date.now()).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit' });

const LEVEL_COLOR = { info: '#3b82f6', warning: '#f59e0b', error: '#ef4444' };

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
const saveImageToAlbum = async (url) => {
  const absolute = new URL(url, window.location.origin).href;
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
      jsApiList: ['downloadFile', 'saveImageToPhotosAlbum'],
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
                  <img src="${esc(image.url)}" alt="${esc(image.name)}" loading="lazy">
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
          await saveImageToAlbum(image.url);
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