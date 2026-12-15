import { ACCEPTANCE_CHAT as C } from '../../config/acceptanceChat.js';

/**
 * 「验收单 → 从飞书聊天选图」的浏览器端交互（2026-12-15）。
 *
 * 1. tt.chooseChat 选单聊/群聊（飞书 JSAPI）
 * 2. 后端用当前登录人的来财 user_access_token 读所选会话最近 5 张图片
 * 3. 弹我们自己的缩略图选择框（最多选 5 张）
 * 4. 选中的图片下载为 File，追加到现有的验收单 file input
 *    —— 后面的拍照/相册选图校验、上传、验收提交链路一个字不用改。
 */

const CHOOSE_CHAT_JSAPI = 'chooseChat';
const TIMEOUT_MS = 12000;
let sdkLoading = null;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const textOf = (key, values = {}) => String(C.texts[key] || '').replace(/\{(\w+)\}/g, (m, name) => (
  Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : m
));
const withTimeout = (promise, ms, message) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(message)), ms);
  Promise.resolve(promise).then(
    (value) => { clearTimeout(timer); resolve(value); },
    (error) => { clearTimeout(timer); reject(error); },
  );
});

export const chatImageUrl = (image = {}) => {
  const query = new URLSearchParams({
    messageId: String(image.messageId || ''),
    fileKey: String(image.fileKey || ''),
  });
  return `${C.endpoints.image}?${query.toString()}`;
};

export const chooseChatOptions = () => ({
  selectType: 0,
  multiSelect: false,
  allowCreateGroup: false,
  showMessageInput: false,
  confirmTitle: C.texts.chooseChatTitle,
  confirmText: C.texts.chooseChatConfirm,
  confirmDesc: C.texts.chooseChatDesc,
});

const loadJssdk = (win, doc, url) => {
  if (win?.h5sdk) return Promise.resolve();
  if (!url || !doc) return Promise.reject(new Error(C.texts.noSdk));
  if (sdkLoading) return sdkLoading;
  sdkLoading = new Promise((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = String(url);
    script.onload = () => resolve();
    script.onerror = () => { sdkLoading = null; reject(new Error(C.texts.noSdk)); };
    doc.head.append(script);
  });
  return sdkLoading;
};

const authRequiredError = () => {
  const error = new Error(C.texts.authRedirect);
  error.authRequired = true;
  return error;
};

export const authRedirectUrl = (win) => {
  const returnTo = `${win.location.pathname || ''}${win.location.search || ''}`;
  return `/api/auth/feishu/start?return_to=${encodeURIComponent(returnTo)}&scope=${encodeURIComponent(C.scopeParam)}`;
};

/** 走飞书 H5 JSAPI 打开会话选择器；取消返回 null。 */
export async function chooseChatByJsapi({
  windowRef = window, documentRef = document, fetchImpl = (...args) => fetch(...args), timeoutMs = TIMEOUT_MS,
} = {}) {
  const pageUrl = String(windowRef.location.href || '').split('#')[0];
  const response = await fetchImpl(`${C.endpoints.signature}?url=${encodeURIComponent(pageUrl)}`, {
    credentials: 'same-origin', cache: 'no-store',
  });
  const signature = await response.json().catch(() => ({}));
  if (response.status === 401) throw authRequiredError();
  if (!response.ok || signature.success === false) throw new Error(signature.error || C.texts.sdkTimeout);

  await withTimeout(loadJssdk(windowRef, documentRef, signature.jssdkUrl || ''), timeoutMs, C.texts.sdkTimeout);
  if (!windowRef.h5sdk?.config) throw new Error(C.texts.noSdk);
  await withTimeout(Promise.resolve(windowRef.h5sdk.config({
    appId: signature.appId, timestamp: signature.timestamp, nonceStr: signature.nonceStr,
    signature: signature.signature,
    jsApiList: Array.isArray(signature.jsApiList) && signature.jsApiList.length
      ? signature.jsApiList : [CHOOSE_CHAT_JSAPI],
  })), timeoutMs, C.texts.sdkTimeout);
  await withTimeout(new Promise((resolve) => { windowRef.h5sdk.ready(resolve); }), timeoutMs, C.texts.sdkTimeout);
  if (typeof windowRef.tt?.chooseChat !== 'function') throw new Error(C.texts.noSdk);
  const result = await withTimeout(new Promise((resolve, reject) => {
    windowRef.tt.chooseChat({
      ...chooseChatOptions(),
      success: resolve,
      fail: reject,
    });
  }), timeoutMs, C.texts.sdkTimeout).catch((error) => {
    if (/cancel/i.test(String(error?.errMsg || error?.message || ''))) return null;
    throw error;
  });
  const picked = Array.isArray(result?.data) ? result.data[0] : null;
  if (!picked?.id) return null;
  return { chatId: String(picked.id), chatType: Number(picked.chatType), name: String(picked.name || '所选会话') };
}

export async function listChatImages(chatId, { fetchImpl = (...args) => fetch(...args) } = {}) {
  const response = await fetchImpl(`${C.endpoints.list}?chatId=${encodeURIComponent(chatId)}`, {
    credentials: 'same-origin', cache: 'no-store',
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401 && body.auth_required === true) return { authRequired: true };
  if (!response.ok || body.success === false) return { ok: false, error: body.error || C.texts.failed };
  const raw = body.images;
  const images = Array.isArray(raw) ? raw : [];
  return { ok: true, images };
}

const timeLabel = (value) => {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(ms));
};

const dialogHtml = ({ images, chatName, left }) => `
  <div class="acp-dialog" role="dialog" aria-modal="true" aria-label="${esc(C.texts.dialogTitle)}">
    <div class="acp-head">
      <h2>${esc(C.texts.dialogTitle)}</h2>
      <button type="button" class="acp-close" data-acp-close aria-label="${esc(C.texts.dialogClose)}">×</button>
    </div>
    <p class="acp-desc">${esc(textOf('dialogDesc', { name: chatName, count: images.length, left }))}</p>
    <div class="acp-grid">
      ${images.map((image, index) => `
        <button type="button" class="acp-item" data-acp-item="${index}" aria-pressed="false">
          <img src="${esc(chatImageUrl(image))}" alt="${esc(textOf('imageAlt', { index: index + 1 }))}" loading="lazy">
          <span class="acp-check" aria-hidden="true">✓</span>
          <span class="acp-time">${esc(timeLabel(image.createTime))}</span>
        </button>`).join('')}
    </div>
    <div class="acp-actions">
      <span class="acp-count" data-acp-count>${esc(textOf('selectedCount', { count: 0 }))}</span>
      <span class="acp-error" data-acp-error role="alert"></span>
      <button type="button" class="acp-btn" data-acp-cancel>${esc(C.texts.dialogCancel)}</button>
      <button type="button" class="acp-btn acp-btn-primary" data-acp-confirm disabled>${esc(C.texts.dialogConfirm)}</button>
    </div>
  </div>`;

export function openChatImageDialog({ images, chatName = '所选会话', limit = C.imageLimit, documentRef = document } = {}) {
  return new Promise((resolve) => {
    const mask = documentRef.createElement('div');
    mask.className = 'acp-mask';
    mask.innerHTML = dialogHtml({ images, chatName, left: limit });
    const selected = new Set();
    const count = mask.querySelector('[data-acp-count]');
    const error = mask.querySelector('[data-acp-error]');
    const confirm = mask.querySelector('[data-acp-confirm]');
    const close = (result) => {
      documentRef.removeEventListener('keydown', onKey);
      mask.remove();
      resolve(result || []);
    };
    const onKey = (event) => { if (event.key === 'Escape') close([]); };
    const sync = () => {
      count.textContent = textOf('selectedCount', { count: selected.size });
      confirm.disabled = selected.size === 0;
    };
    mask.addEventListener('click', (event) => {
      if (event.target === mask || event.target.closest('[data-acp-close]') || event.target.closest('[data-acp-cancel]')) {
        close([]);
        return;
      }
      const item = event.target.closest('[data-acp-item]');
      if (!item) return;
      const index = Number(item.dataset.acpItem);
      if (selected.has(index)) {
        selected.delete(index);
        item.classList.remove('is-selected');
        item.setAttribute('aria-pressed', 'false');
        error.textContent = '';
      } else if (selected.size >= limit) {
        error.textContent = textOf('tooMany', { left: limit });
      } else {
        selected.add(index);
        item.classList.add('is-selected');
        item.setAttribute('aria-pressed', 'true');
        error.textContent = '';
      }
      sync();
    });
    confirm.addEventListener('click', () => close([...selected].map((index) => images[index]).filter(Boolean)));
    documentRef.addEventListener('keydown', onKey);
    documentRef.body.append(mask);
    confirm?.focus?.();
    sync();
  });
}

const safeExt = (mime) => {
  const sub = String(mime || '').split('/')[1] || 'jpg';
  return sub === 'jpeg' ? 'jpg' : sub.replace(/[^a-z0-9]/gi, '') || 'jpg';
};

export const appendFilesToInput = (input, files) => {
  if (!input || !files?.length) return 0;
  if (typeof DataTransfer !== 'function') throw new Error(C.texts.dataTransferMissing);
  const transfer = new DataTransfer();
  for (const file of Array.from(input.files || [])) transfer.items.add(file);
  for (const file of files) transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return files.length;
};

async function downloadChatImage(image, fetchImpl = (...args) => fetch(...args)) {
  const response = await fetchImpl(chatImageUrl(image), { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error(C.texts.downloadFailed);
  const blob = await response.blob();
  const mime = String(response.headers?.get?.('content-type') || blob.type || 'image/jpeg').split(';')[0];
  if (!mime.startsWith('image/')) throw new Error(C.texts.downloadFailed);
  const stamp = Math.max(0, Number(image.createTime) || Date.now());
  const file = new File([blob], `验收单-聊天-${stamp}-${String(image.messageId || '').slice(-6)}.${safeExt(mime)}`, { type: mime });
  if (file.size > 10 * 1024 * 1024) throw new Error('单张验收单不能超过 10MB。');
  return file;
}

/** 点「从飞书聊天选图」的完整流程：选会话 → 选最近 5 张里的某几张 → 追加到验收单 input。 */
export async function pickChatImagesToInput({
  input, button = null, notify = () => {},
  documentRef = document, windowRef = window,
  fetchImpl = (...args) => fetch(...args), timeoutMs = TIMEOUT_MS,
} = {}) {
  if (!input) return { ok: false, reason: 'input_missing' };
  if (button?.disabled) return { ok: false, reason: 'busy' };
  const left = C.imageLimit - Array.from(input.files || []).length;
  if (left <= 0) { notify(C.texts.noSlots); return { ok: false, reason: 'full' }; }
  const label = button?.textContent || C.texts.button;
  const setBusy = (message) => { if (button) { button.disabled = true; button.textContent = message; } };
  try {
    setBusy(C.texts.choosing);
    const chat = await chooseChatByJsapi({ windowRef, documentRef, fetchImpl, timeoutMs });
    if (!chat) { notify(C.texts.cancelled); return { ok: false, reason: 'cancelled' }; }
    setBusy(C.texts.loading);
    const listed = await listChatImages(chat.chatId, { fetchImpl });
    if (listed.authRequired) {
      setBusy(C.texts.authRedirect);
      notify(C.texts.authRedirect);
      windowRef.location.assign(authRedirectUrl(windowRef));
      return { ok: false, reason: 'auth_required' };
    }
    if (!listed.ok) throw new Error(listed.error || C.texts.failed);
    if (!listed.images.length) { notify(C.texts.empty); return { ok: false, reason: 'empty' }; }
    setBusy(C.texts.dialogTitle);
    const images = await openChatImageDialog({ images: listed.images, chatName: chat.name, limit: left, documentRef });
    if (!images.length) return { ok: false, reason: 'cancelled' };
    setBusy(C.texts.downloading);
    const files = [];
    for (const image of images) files.push(await downloadChatImage(image, fetchImpl));
    appendFilesToInput(input, files);
    notify(textOf('added', { count: files.length }));
    return { ok: true, added: files.length };
  } catch (error) {
    if (error?.authRequired) {
      windowRef.location.assign(authRedirectUrl(windowRef));
      return { ok: false, reason: 'auth_required' };
    }
    notify(String(error?.message || C.texts.failed));
    return { ok: false, reason: 'failed' };
  } finally {
    if (button) { button.disabled = false; button.textContent = label; }
  }
}
