'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/opt/box2bitable/server/node_modules/@playwright/test');
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const PROFILE = process.env.EOS_PROFILE || path.join(DATA_DIR, 'eos-profile');
const CHROME = process.env.EOS_CHROME || '/home/ubuntu/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const COLLECTOR = process.env.EOS_COLLECTOR || path.join(DATA_DIR, 'eos-collector.v1.3.1.user.js');
const STATUS = path.join(DATA_DIR, 'eos-bridge-status.json');
const LIVE_URL = 'https://eos.douyin.com/livesite/live/current';
const log = (event, extra={}) => console.log(JSON.stringify(Object.assign({ ts: new Date().toISOString(), event }, extra)));
const writeStatus = (status) => { try { fs.writeFileSync(STATUS, JSON.stringify(Object.assign({ updatedAt: new Date().toISOString() }, status))); } catch (e) {} };
(async () => {
  const collector = fs.readFileSync(COLLECTOR, 'utf8');
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    headless: true, executablePath: CHROME, viewport: { width: 1280, height: 900 }, locale: 'zh-CN',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  await ctx.addInitScript({ content: collector });
  let page = ctx.pages()[0] || await ctx.newPage();
  const closeCtx = async () => { try { await ctx.close(); } catch (e) {} process.exit(0); };
  process.on('SIGINT', closeCtx); process.on('SIGTERM', closeCtx);
  await page.goto(LIVE_URL, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(e => log('goto_error', { message: String(e.message || e).slice(0, 200) }));
  let lastNav = Date.now();
  let lastState = '';
  for (let i = 0; i < 100000; i++) {
    await page.waitForTimeout(5000).catch(() => {});
    try {
      if (page.isClosed()) { page = await ctx.newPage(); await page.goto(LIVE_URL, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {}); }
      const url = page.url();
      const text = await page.evaluate(() => document.body.innerText || '').catch(() => '');
      const creds = await page.evaluate(() => ({
        version: window.__DY_VERSION || null,
        debug: window.__DY_DEBUG ? window.__DY_DEBUG() : null,
        push: window.__DY_PUSH_DEBUG ? window.__DY_PUSH_DEBUG() : null,
        badge: (() => { try { const els = [...document.querySelectorAll('div')]; const b = els.find(e => (e.textContent || '').startsWith('评论采集：')); return b ? b.textContent : null; } catch (e) { return null; } })(),
      })).catch(() => null);
      const onLogin = url.includes('/livesite/login') || text.includes('扫码登录') || text.includes('无权限访问');
      const idle = !onLogin && text.includes('未开播');
      const state = onLogin ? 'needs_login' : (idle ? 'idle' : 'live');
      if (state !== lastState) { lastState = state; log('state_change', { state, url, version: creds && creds.version }); }
      writeStatus({ state, url, version: creds && creds.version, debug: creds && creds.debug, push: creds && creds.push, badge: creds && creds.badge, text: text.replace(/\s+/g, ' ').slice(0, 200) });
      if (onLogin) {
        // 登录失效需要人工重新扫码；慢速刷新保持页面（不自动登录）
      } else if (idle) {
        // 还没开播：定期刷新页面，开播后尽快进入直播间中控台
        if (Date.now() - lastNav > 20000) {
          await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
          lastNav = Date.now();
          await page.waitForTimeout(5000).catch(() => {});
        }
      }
    } catch (err) {
      log('loop_error', { message: String(err && err.message || err).slice(0, 200) });
    }
  }
  await closeCtx();
})().catch(e => { log('fatal', { message: String(e && e.stack || e).slice(0, 400) }); process.exit(1); });
