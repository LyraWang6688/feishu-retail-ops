'use strict';
import { WORKBENCH_NOTIFICATION_TEXTS as T } from '../../config/notifications.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const timeText = (ts) => new Date(Number(ts) || Date.now()).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

const LEVEL_COLOR = { info: '#3b82f6', warning: '#f59e0b', error: '#ef4444' };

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
              <div class="wn-time">${esc(timeText(item.ts))}</div>
            </div>
          </div>`).join('') : `<div class="wn-empty">${esc(T.empty)}</div>`}</div>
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
        .wn-empty{padding:28px;text-align:center;color:#999}
      </style>`;
    host.querySelector('[data-wn-read-all]')?.addEventListener('click', async () => {
      try {
        await fetch('/api/workbench/notifications/read', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ all: true }) });
        await load();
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
      // 只有最近 15 分钟内的额度故障才显示红色状态（旧通知不清空时会一直红）。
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