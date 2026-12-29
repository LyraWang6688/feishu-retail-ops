'use strict';

/**
 * 直播助手（live-assistant）在工作台这一侧的配置。
 *
 * ⚠️ 提示页地址里带私密访问 token，**只从服务器 .env 读**，不进前端静态配置/仓库。
 */
const LIVE_ASSISTANT_HINT_URL_ENV = 'LIVE_ASSISTANT_HINT_URL';

function getLiveAssistantHintUrl(env = process.env) {
  const raw = String(env[LIVE_ASSISTANT_HINT_URL_ENV] || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

// 用户可见文案（新增硬编码中文守卫要求进配置）。
const LIVE_ASSISTANT_TEXTS = Object.freeze({
  hintUrlMissing: '直播助手提示页地址尚未配置',
});

module.exports = { LIVE_ASSISTANT_HINT_URL_ENV, LIVE_ASSISTANT_TEXTS, getLiveAssistantHintUrl };
