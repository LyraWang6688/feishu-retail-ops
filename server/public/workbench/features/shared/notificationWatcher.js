'use strict';
import { showToast } from './toast.js';
import { WORKBENCH_NOTIFICATION_TEXTS as T } from '../../config/notifications.js';

/** 红点：配置一级 tab + 消息通知子 tab（有未读就亮）。 */
const applyDot = (element, unread) => {
  if (!element) return;
  let dot = element.querySelector('.wn-red-dot');
  if (!unread) { dot?.remove(); return; }
  if (!dot) {
    dot = document.createElement('span');
    dot.className = 'wn-red-dot';
    dot.setAttribute('aria-label', T.unread);
    element.appendChild(dot);
  }
};
const paintBadges = (unread) => {
  applyDot(document.querySelector('.main-tab[data-module="product"]'), unread);
  applyDot(document.querySelector('[data-domain-page="product-notifications"]'), unread);
};

/** 轮询未读数：有新增 → 统一 toast + 两处红点。 */
export const startNotificationWatcher = (options = {}) => {
  const fetchImpl = options.fetch || ((...args) => fetch(...args));
  const intervalMs = Number(options.intervalMs) > 0 ? Number(options.intervalMs) : 15000;
  const onToast = options.toast || showToast;
  let lastUnread = null;
  let stopped = false;
  const poll = async () => {
    if (stopped) return;
    try {
      const response = await fetchImpl('/api/workbench/notifications?limit=1', { credentials: 'same-origin', cache: 'no-store' });
      const body = await response.json();
      if (!response.ok || body?.success !== true) return;
      const unread = Number(body.unread) || 0;
      paintBadges(unread);
      if (lastUnread !== null && unread > lastUnread && T.newMessageToast) onToast(T.newMessageToast);
      lastUnread = unread;
    } catch (_) { /* 轮询失败静默，下次再试 */ }
  };
  void poll();
  const timer = setInterval(poll, intervalMs);
  if (typeof window !== 'undefined') {
    window.addEventListener('workbench:view-change', poll);
    window.addEventListener('workbench:notifications-changed', poll);
  }
  return { poll, stop: () => { stopped = true; clearInterval(timer); } };
};