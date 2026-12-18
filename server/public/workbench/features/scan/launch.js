/**
 * ⭐ 工作台「领域录单」卡片：点一下 ⇒ 飞书 JSAPI 扫一扫 ⇒ 带领域参数落到扫码页。
 *
 * 依据（2026-10-27）：扫一扫按业务拆开，不再有全局扫一扫；从销售进来只显示销售，
 * 从补货/退货/库存进来只显示对应领域。底层仍然复用既有 JSAPI 签名与扫码页 `?from=`。
 *
 * 边界：
 *   · 不新开业务接口：签名走既有 `/api/workbench/lark/jsapi-signature`；
 *   · 不重写扫码页：扫到后只负责跳 `/r/{id}?from=<realm>`（或保留完整 URL 并替换 from）；
 *   · 相机只能由飞书 h5sdk 提供：Chrome / PC 没有 h5sdk 时给明确人话，不静默。
 */
import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';

export const SCAN_SIGNATURE_PATH = '/api/workbench/lark/jsapi-signature';

const DEFAULT_TIMEOUT_MS = 8000;
const SCAN_TIMEOUT_MS = 120000;

const withTimeout = (promise, ms, code) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(code)), ms);
  Promise.resolve(promise).then(
    (value) => { clearTimeout(timer); resolve(value); },
    (error) => { clearTimeout(timer); reject(error); },
  );
});

const loadSdk = (url) => new Promise((resolve, reject) => {
  if (window.h5sdk) return resolve();
  if (!url) return reject(new Error('jssdk_missing'));
  const script = document.createElement('script');
  script.src = String(url);
  script.onload = () => resolve();
  script.onerror = () => reject(new Error('jssdk_load_failed'));
  document.head.append(script);
  return undefined;
});

const withRealm = (url, realm) => {
  try {
    const parsed = new URL(url, window.location.origin);
    parsed.searchParams.set('from', realm);
    return parsed.origin === window.location.origin
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : parsed.toString();
  } catch {
    return '';
  }
};

/**
 * 只做「签名 → 加载 h5sdk → 扫一次」，返回扫到的原始字符串。
 * 售后扫一扫也要用同一条链路，避免复制一份签名/相机代码。
 */
export async function scanCodeRaw(realm, options = {}) {
  const signature = await api.get(`${SCAN_SIGNATURE_PATH}?url=${encodeURIComponent(window.location.href.split('#')[0])}`);
  await withTimeout(loadSdk(signature?.jssdkUrl || ''), DEFAULT_TIMEOUT_MS, 'jssdk_timeout');
  if (!window.h5sdk || typeof window.h5sdk.config !== 'function') throw new Error('jssdk_missing');
  await withTimeout(window.h5sdk.config({
    appId: signature.appId,
    timestamp: signature.timestamp,
    nonceStr: signature.nonceStr,
    signature: signature.signature,
    jsApiList: Array.isArray(signature.jsApiList) && signature.jsApiList.length
      ? signature.jsApiList : ['scanCode'],
  }), DEFAULT_TIMEOUT_MS, 'config_timeout');
  await withTimeout(new Promise((resolve) => window.h5sdk.ready(resolve)), DEFAULT_TIMEOUT_MS, 'ready_timeout');
  if (!window.tt || typeof window.tt.scanCode !== 'function') throw new Error('scan_unsupported');
  options.onOpened?.();
  const result = await withTimeout(new Promise((resolve, reject) => {
    return window.tt.scanCode({ scanType: ['qrCode'], success: resolve, fail: reject });
  }), SCAN_TIMEOUT_MS, 'scan_timeout');
  return result?.result;
}

/** 扫到的内容 → 落点；认不出就返回空串（不猜）。 */
export const scanTargetUrl = (scanned, realm, origin = window.location.origin) => {
  const raw = String(scanned || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      url.searchParams.set('from', realm);
      return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : url.toString();
    } catch { return ''; }
  }
  if (raw.startsWith('/')) return withRealm(raw, realm);
  if (/[\s?#]/.test(raw)) return '';
  return `/r/${encodeURIComponent(raw)}?from=${encodeURIComponent(realm)}`;
};

/** 扫一扫生命周期埋点（不阻塞、不抛）。 */
const reportLaunch = (realm, result, startedAt) => {
  try {
    const reporter = typeof window !== 'undefined' ? window.dshUiTap : null;
    const durationMs = Math.max(0, Date.now() - Number(startedAt || Date.now()));
    if (reporter && typeof reporter.diagnostic === 'function') {
      reporter.diagnostic('scan_launch', { realm, result, durationMs }, { path: '/api/workbench/ui-tap', page: 'workbench' });
    }
  } catch { /* telemetry must never block scanning */ }
};

const actionButtonHtml = (action = {}) => {
  const label = escapeHtml(action.label || '');
  const notice = action.notice == null ? '' : String(action.notice);
  const href = action.href == null ? '' : String(action.href);
  let attrs = ` data-card-action-href="${escapeHtml(href)}"`;
  if (action.scanRealm) attrs = ` data-card-action-scan-realm="${escapeHtml(action.scanRealm)}"`;
  else if (action.scanAfterSales) attrs = ' data-card-action-scan-after-sales="1"';
  else if (notice) attrs = ` data-card-action-notice="${escapeHtml(notice)}"`;
  return `<button class="entry-card-action" type="button"${attrs} data-tap-target="${escapeHtml('card-action:' + (action.label || ''))}">${label}</button>`;
};

const cardsHtml = (cards = []) => cards.map((card) => {
  const hasHead = Boolean(card.icon || card.title);
  const body = hasHead ? `<span class="icon">${escapeHtml(card.icon || '')}</span>
      <h3>${escapeHtml(card.title || '')}</h3>` : '';
  if (card.disabled) {
    return `<div class="entry-card disabled-card" aria-disabled="true" data-scan-disabled="true">${body}</div>`;
  }
  if (Array.isArray(card.actions) && card.actions.length) {
    const twoColumns = Number(card.actionColumns) === 2 ? ' entry-card-actions--two' : '';
    const aria = card.ariaLabel ? ` role="group" aria-label="${escapeHtml(card.ariaLabel)}"` : '';
    return `<div class="entry-card entry-card--actions${card.fullWidth ? ' entry-card--wide' : ''}" data-card-actions${aria}>
      ${hasHead ? `<div class="entry-card-head">${body}</div>` : ''}
      <div class="entry-card-actions${twoColumns}">${card.actions.map(actionButtonHtml).join('')}</div>
    </div>`;
  }
  if (card.jumpTo) {
    return `<button class="entry-card card-button" type="button" data-jump="${escapeHtml(card.jumpTo)}" data-tap-target="${escapeHtml('jump:' + card.jumpTo)}">${body}</button>`;
  }
  if (card.scanRealm) {
    return `<button class="entry-card card-button" type="button" data-scan-realm="${escapeHtml(card.scanRealm)}" data-tap-target="${escapeHtml('scan:' + card.scanRealm)}">${body}</button>`;
  }
  if (card.scanAfterSales) {
    return `<button class="entry-card card-button" type="button" data-scan-after-sales="1" data-tap-target="scan:after_sales">${body}</button>`;
  }
  return `<a class="entry-card" href="${escapeHtml(card.href || '')}" rel="noopener" data-tap-target="${escapeHtml('link:' + (card.title || ''))}">${body}</a>`;
}).join('\n');

const groupsHtml = (groups = []) => groups.map((group) => `
    <section class="scan-group" data-scan-group="${escapeHtml(group.id || '')}" aria-label="${escapeHtml(group.title || '')}">
      <h2 class="scan-group-title">${escapeHtml(group.title || '')}</h2>
      <div class="domain-cards">${cardsHtml(group.cards || [])}</div>
    </section>`).join('\n');

export const scanCardsPageHtml = (page = {}) => {
  const cards = page.cards || [];
  const content = Array.isArray(page.groups)
    ? `<div class="scan-groups">${groupsHtml(page.groups)}</div>`
    : `<div class="domain-cards">${cardsHtml(cards)}</div>`;
  return `
  <div class="domain-page" data-page-kind="scan-cards">
    ${content}
    <p class="hint" data-view="scan-launch-notice" role="status" aria-live="polite"></p>
  </div>`;
};

export function createScanCardsModule(page = {}) {
  let scanNow = null;
  const texts = {
    noSdk: '这台设备调不起飞书扫一扫：请在飞书里打开工作台再试一次。',
    failed: '扫码没有成功，请再试一次。',
    timeout: '飞书扫一扫没响应（超时了）：请退出这一页重进再试一次。',
    empty: '没有扫到内容，请对着货品二维码再扫一次。',
    ...(page.texts || {}),
  };
  return {
    mount(container) {
      if (!container) return;
      const permissions = Array.isArray(window.__WORKBENCH_ACTOR?.permissions)
        ? window.__WORKBENCH_ACTOR.permissions : [];
      const visibleCards = (cards = []) => cards.filter((card) => (
        !card.permission || permissions.includes(card.permission)
      ));
      const visiblePage = Array.isArray(page.groups)
        ? {
          ...page,
          groups: page.groups
            .map((group) => ({ ...group, cards: visibleCards(group.cards) }))
            .filter((group) => group.cards.length),
        }
        : { ...page, cards: visibleCards(page.cards) };
      container.innerHTML = scanCardsPageHtml(visiblePage);
      const notice = container.querySelector('[data-view="scan-launch-notice"]');
      let noticeTimer = null;
      // 扫描中的状态保持；取消/失败/超时只短暂提示，避免一行提示长期占着页面。
      const show = (text, autoHideMs = 0) => {
        if (!notice) return;
        if (noticeTimer) clearTimeout(noticeTimer);
        notice.textContent = String(text || '');
        if (autoHideMs > 0) {
          noticeTimer = setTimeout(() => { notice.textContent = ''; noticeTimer = null; }, autoHideMs);
        }
      };
      let busy = false;

      const scanAfterSales = async () => {
        try {
          const scanned = await scanCodeRaw('after_sales');
          const raw = String(scanned || '').trim();
          let recordId = '';
          try {
            const url = new URL(raw, window.location.origin);
            const match = url.pathname.match(/^\/r\/([^/]+)/);
            if (match) recordId = decodeURIComponent(match[1]);
          } catch { /* raw id below */ }
          if (!recordId && /^[A-Za-z0-9_-]+$/.test(raw)) recordId = raw;
          if (!recordId) { show(texts.empty, 4000); return; }
          window.location.href = '/workbench/after-sales.html?productRecordId=' + encodeURIComponent(recordId);
        } catch (error) {
          if (/cancel/i.test(String(error?.errMsg || error?.message || ''))) return;
          show(texts.failed, 4000);
        }
      };

      const scan = async (realm) => {
        if (busy) return;
        busy = true;
        const startedAt = Date.now();
        try {
          const scanned = await scanCodeRaw(realm, { onOpened: () => reportLaunch(realm, 'opened', startedAt) });
          const target = scanTargetUrl(scanned, realm);
          if (!target) { reportLaunch(realm, 'failed', startedAt); show(texts.empty, 4000); return; }
          reportLaunch(realm, 'scanned', startedAt);
          window.location.href = target;
        } catch (error) {
          const code = String(error?.message || '');
          if (code === 'jssdk_missing' || code === 'jssdk_load_failed' || code === 'scan_unsupported') { reportLaunch(realm, 'unsupported', startedAt); show(texts.noSdk, 6000); }
          else if (code === 'scan_timeout' || code === 'jssdk_timeout' || code === 'config_timeout' || code === 'ready_timeout') { reportLaunch(realm, 'timeout', startedAt); show(texts.timeout, 6000); }
          else if (/cancel/i.test(String(error?.errMsg || ''))) { reportLaunch(realm, 'cancelled', startedAt); /* 用户取消：不提示 */ }
          else { reportLaunch(realm, 'failed', startedAt); show(texts.failed, 4000); }
        } finally {
          busy = false;
        }
      };

      scanNow = () => (page.scanRealm ? scan(page.scanRealm) : undefined);
      container.querySelectorAll('[data-scan-realm]').forEach((button) => {
        button.addEventListener('click', () => { void scan(button.dataset.scanRealm); });
      });
      container.querySelectorAll('[data-scan-after-sales]').forEach((button) => {
        button.addEventListener('click', () => { void scanAfterSales(); });
      });
      container.querySelectorAll('[data-card-action-scan-realm]').forEach((button) => {
        button.addEventListener('click', () => { void scan(button.dataset.cardActionScanRealm); });
      });
      container.querySelectorAll('[data-card-action-scan-after-sales]').forEach((button) => {
        button.addEventListener('click', () => { void scanAfterSales(); });
      });
      container.querySelectorAll('[data-card-action-notice]').forEach((button) => {
        button.addEventListener('click', () => show(button.dataset.cardActionNotice || '', 3000));
      });
      container.querySelectorAll('[data-card-action-href]').forEach((button) => {
        button.addEventListener('click', () => {
          const href = String(button.dataset.cardActionHref || '').trim();
          if (href) window.location.href = href;
        });
      });
    },
    scanNow: () => { if (scanNow) scanNow(); },
  };
}
