import { requireFeishuAuth, showLoginButton } from './core/auth.js';
import { describeError, showPageError } from './core/ui.js';
import { mainTabsHtml, MAIN_TABS } from './core/tabs.js';
import { TAP_TELEMETRY, FLUENCY_TELEMETRY } from './config/telemetry.js';
import { createFluencyTracker, installFluencyObservers } from './shared/ui-fluency.js';
import { createDomainModule } from './features/domains/index.js';
import { maybeShowAttendancePrompt } from './features/domains/attendancePrompt.js';
import { startNotificationWatcher } from './features/shared/notificationWatcher.js';

/**
 * ⭐⭐ 2026-10-14 晚（埋点 P0 ⑤「工作台接同一套上报」）：
 *   工作台与**扫码页**用的是**同一份**客户端实现（`shared/ui-tap.js`，由各 html 先用
 *   `<script src>` 加载 ⇒ 这里只有 `window.dshUiTap`）—— 本函数只做**一次委托绑定**：
 *     · 带 `[data-tap-target]` 的元素（留给以后按需加）⇒ 记一条 `ui.tap`；
 *     · 表单提交 ⇒ 把 `tap_id` 塞进表单（写请求随后带上它 ⇒ 服务端记 `ui.tap.result`）。
 *   ⭐ 一级 tab 那几格**不加属性**（它们的 HTML 形状被好几条哨兵逐字钉着）⇒ 由下面
 *      `bindMainTabClicks` 的**既有**监听调 `trackTap`，走的是**同一个**上报实现 ✓。
 *   ⚠️ 绑在**鉴权之前**（与 tab 渲染同一条理由）：未登录时页面也点得动，埋点照样有据；
 *   🔴 埋点**绝不**影响她的操作：脚本没加载 / 报错 ⇒ 静默返回（`try` 包住）；
 *      也**绝不**取消浏览器默认行为（那一格是 AppLink，拦了就"点了没反应" ✗）。
 */
// ⭐ 2026-11-08：前端流畅性观测接入（默认随工作台加载）。
//   - 只记录白名单事实（骨架停留 / 卡片替换 / 页面 / 表单 / 前端错误），不碰表单值与 PII；
//   - 通过既有 ui-tap 端点和 tap_id 关联，不新造事件名；
//   - 页面级模块也可调用 window.dshFluency.* 补业务事实。
let fluency = null;

function initFluency() {
  try {
    const reporter = typeof window === 'undefined' ? null : window.dshUiTap;
    if (!reporter || typeof reporter.track !== 'function') return null;
    const tracker = createFluencyTracker({
      slowMs: FLUENCY_TELEMETRY.slowMs,
      page: TAP_TELEMETRY.page,
      post: (payload) => reporter.track(payload.target, {
        path: TAP_TELEMETRY.path,
        page: TAP_TELEMETRY.page,
        extra: payload,
      }),
    });
    installFluencyObservers({ tracker });
    window.dshFluency = tracker;
    return tracker;
  } catch {
    return null;
  }
}

function bindTapTelemetry() {
  try {
    const reporter = typeof window === 'undefined' ? null : window.dshUiTap;
    if (!reporter || typeof reporter.bind !== 'function') return;
    reporter.bind({
      path: TAP_TELEMETRY.path,
      page: TAP_TELEMETRY.page,
      formField: TAP_TELEMETRY.formField,
      // fluency 已装 error/rejection observers ⇒ 不再重复绑一份
      diagnostics: !fluency,
    });
  } catch {
    // 埋点失败从不影响她操作 ✓
  }
}

// ⭐⭐ 一级 tab（业务负责人 2026-10-09 定的**最终结构**）：
//   ① 销售 · ② 库存 · ③ 采购 · ④ 货品 —— **按业务领域分**（不再按动作分）。
//   每个领域的**子页面清单**在 `config/domains.js`（销售建单 / 订单列表 / 销售查询…）。
// ⚠️ **文案 / 顺序 / data-module 的唯一来源是 `config/tabs.js` 的 `MAIN_TABS`**，
//    由 `core/tabs.js` 的 `mainTabsHtml()` 渲染进 `#main-tabs`（配置先行：加减 tab 只改配置）。
//
// ⚠️ 旧的一级 tab（信息录入 / 信息查询 / 订单列表）的口径**不是被推翻，而是被收编**：
//    · 销售查询已改自研页；库存全仓查询入口已退场；
//    · 订单列表 → 拆进「销售 · 订单列表」「采购 · 采购订单列表」（同一个 `features/orders` 模块）；
//    · 信息录入（原「常用功能」）→ 它的三张卡在四个领域 tab 上都有对应入口
//      （采购 → 报货 / 退货两张表单卡 · 库存 → 手工调整 · 货品 → 标签打印）。
//      ⚠️ 2026-10-09 下半场：业务负责人点头把承载它的那四个老页面**整个删掉**
//      （`common.html` / `others.html` / `purchase.html` / `purchase-return.html`，
//      口径：「代码从仓库里删，不是隐藏」）⇒ （已删除的旧首页模块）
//      **当前没有任何页面挂载**（`standalone.js` 的注册已摘），只是先留着没删。
const modules = new Map([
  // ── 一级 tab 的来源（顺序 = `config/tabs.js` 的 MAIN_TABS；第一条 = 她 2026-10-13 定的「扫一扫」）──
  ['sales', createDomainModule('sales')],
  ['inventory', createDomainModule('inventory')],
  ['purchase', createDomainModule('purchase')],
  ['product', createDomainModule('product')],
  // 分析（2026-12-04）：原创作 Tab 替换，页面在 config/domains.js 的 analysis 领域。
  ['analysis', createDomainModule('analysis')],
  // 营销（2026-12-29）：一级 tab，入口在 config/domains.js 的 marketing 领域。
  ['marketing', createDomainModule('marketing')],
]);

const mounted = new Map();
const host = document.getElementById('module-host');
// 页面加载时打开的 tab = 第一个可见 tab（配置里的第一条 = 「销售」）。
// 写死某个 module 会在 tab 顺序调整后又对不上，所以从 DOM 里取。
let initialModule = 'sales';

// 把一级 tab 渲染进 nav —— 文案 / 顺序 / data-module 全部来自 `config/tabs.js`（配置先行）。
// ⭐⭐ 2026-10-13 晚（她真机：「**就是点那个 tab 上的扫一扫**」）：
//    「扫一扫」那一格**本身**是 `<a href="<AppLink>">` ⇒ 点它 = **用户手势** ⇒ 飞书放行 ⇒ 弹摄像头 ✓
//    ⚠️ **没有**任何 JS 导航（`location.assign` 那种在她飞书里不生效 ✗ 已删）；
//    ⚠️ 也**不**在进工作台时自动弹 ✗（她踩到的正是这个 ✗）。点一次弹一次（原生链接、无状态 ✓）。
// ⭐⭐ 2026-10-13 晚（她第三次催）：**首屏就把那一格渲染成 `<a href=AppLink>`** ✓
//    ⇒ 不再依赖 `/scan-entry` 的返回时机（她那条"点了没反应/落到别的页"的两个怀疑点都消除 ✓）
//    ⚠️ PC 上飞书 AppLink 不支持 ⇒ 等接口回来说 canScan=false 时，**把那一格藏起来**（不给死格子 ✗）
// 扫一扫按领域拆开后，不再有全局扫一扫；首屏固定从销售进入。
function renderMainTabs() {
  const nav = document.getElementById('main-tabs');
  nav.innerHTML = mainTabsHtml(MAIN_TABS);
  const first = nav.querySelector('.main-tab:not(.hidden)');
  initialModule = first?.dataset.module || 'sales';
}

/** 只给"不是链接"的格子绑面板切换（链接格交给浏览器 ✓ 不要拦它的默认行为 ✗） */
function bindMainTabClicks() {
  document.querySelectorAll('.main-tab:not([href])').forEach((tab) => {
    if (tab.dataset.bound === '1') return;
    tab.dataset.bound = '1';
    tab.addEventListener('click', () => {
      // ⭐⭐ 2026-10-14 晚（埋点 P0 ⑤）：她点 tab ⇒ 走**同一份**上报实现（`shared/ui-tap.js`）。
      //    ⚠️ 在这里上报（而不是给 tab 加属性）：tab 的 HTML 形状被好几条哨兵**逐字钉着**
      //      （`workbenchScanEntry` / `workbenchMainTitle` 等）⇒ 一个属性都不加 ✓ 判据不放宽 ✓
      //    ⚠️ 一次**点击**记一条（服务端按窗口判 `ui.tap.repeated`）—— 埋点失败静默 ✓
      trackTap(`tab:${tab.dataset.module}`);
      // 2026-11-19：无「返回」按钮后，再点一次当前一级 tab 也要回到该页第一屏。
      if (tab.classList.contains('active')) {
        const module = modules.get(tab.dataset.module);
        if (module?.reset?.()) return;
      }
      activateModule(tab.dataset.module, { userInitiated: true });
    });
  });
}

/** 埋点上报的**唯一入口**（埋点失败 / 脚本没加载 ⇒ 静默，绝不影响她要做的操作 ✓）。 */
function trackTap(target) {
  try {
    const reporter = typeof window === 'undefined' ? null : window.dshUiTap;
    if (!reporter || typeof reporter.track !== 'function') return;
    reporter.track(target, { path: TAP_TELEMETRY.path, page: TAP_TELEMETRY.page });
  } catch { /* 埋点失败从不影响她操作 ✓ */ }
}

// 通用 DOM 观测：骨架出现/消失、表单展开、卡片数量变化。
// 不绑定业务逻辑，只是把 ui-fluency 的 tracker 接到现有 DOM 上。
function installPanelFluency(container, moduleId) {
  if (!fluency || !container || container.dataset.fluencyBound === '1') return;
  container.dataset.fluencyBound = '1';
  let skeletonSeen = false;
  let cardCount = container.querySelectorAll('.entry-card, .sd-card, .pr-group').length;
  const skeleton = () => container.querySelector('.section-loading, [data-sd-status="loading"]');
  const scan = () => {
    const visible = Boolean(skeleton());
    if (visible && !skeletonSeen) { skeletonSeen = true; fluency.skeletonShown(); }
    if (!visible && skeletonSeen) { skeletonSeen = false; fluency.skeletonReplaced('dom'); }
    const nextCount = container.querySelectorAll('.entry-card, .sd-card, .pr-group').length;
    if (nextCount !== cardCount) { cardCount = nextCount; fluency.cardSwapped(moduleId); }
    container.querySelectorAll('form').forEach((form) => {
      if (form.dataset.fluencySeen === '1') return;
      form.dataset.fluencySeen = '1';
      fluency.formRevealed(form.getAttribute('data-as-return-form') !== null ? 'after_sales_return'
        : 'form');
    });
  };
  try {
    new MutationObserver(scan).observe(container, { childList: true, subtree: true });
  } catch { /* observer 不可用不影响页面 */ }
  scan();
}

const dispatchWorkbenchEvent = (name, detail = {}) => {
  try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch (error) { /* 老 WebView */ }
};

function activateModule(moduleId, { userInitiated = false, deepLink = null } = {}) {
  if (userInitiated) dispatchWorkbenchEvent('workbench:view-change', { moduleId });
  showPageError('');
  document.querySelectorAll('.main-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.module === moduleId));
  mounted.forEach((container, id) => container.classList.toggle('hidden', id !== moduleId));
  if (mounted.has(moduleId)) return;
  const module = modules.get(moduleId);
  if (!module) return showPageError(`未知工作台模块：${moduleId}`);
  const container = document.createElement('div');
  container.dataset.modulePanel = moduleId;
  host.append(container);
  mounted.set(moduleId, container);
  module.mount(container, deepLink || {});
  dispatchWorkbenchEvent('workbench:module-mounted', { moduleId });
  fluency?.realmEntered(moduleId);
  installPanelFluency(container, moduleId);
}

/**
 * ⭐⭐ 2026-11-17：扫码页「库存调整」按钮的深链参数。
 *
 *   /workbench/?module=inventory&page=inventory-adjust&product=<recordId>
 *
 * 以前工作台**完全不读 URL** ⇒ 永远打开第一个 tab（销售）。这里只认这三个参数：
 *   · module 必须是 modules 里真实存在的键，否则忽略（回落到第一个 tab）；
 *   · page 由各领域模块自己按 domain.pages 校验；
 *   · product 只认 record_id 形状（features/inventory/adjustment.js 再校验一次）；
 *   · return_to 只认站内 /g/ 或 /r/ 路径，避免开放跳转。
 * 解析失败（老 WebView / 坏 URL）⇒ 与改动前逐字一样，不影响正常打开。
 */
function readDeepLink() {
  try {
    const params = new URLSearchParams(window.location.search || '');
    return {
      module: String(params.get('module') || '').trim(),
      page: String(params.get('page') || '').trim(),
      productId: String(params.get('product') || '').trim(),
      returnTo: String(params.get('return_to') || '').trim(),
    };
  } catch {
    return { module: '', page: '', productId: '' };
  }
}

/** 2026-12-04：登录后读当前人的角色权限（每日现金等按角色显示）。失败按无权限处理。 */
async function loadWorkbenchActor() {
  try {
    const response = await fetch('/api/workbench/staff/me', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return null;
    const body = await response.json();
    return body?.actor || null;
  } catch {
    return null;
  }
}

async function start() {
  // ⭐ 2026-11-08：先装流畅性观测，再绑点击委托（避免重复绑 error 监听）。
  fluency = initFluency();
  // ⭐⭐ 2026-10-14 晚（埋点 P0 ⑤）：先绑埋点委托（与 tab 渲染同一条理由 —— 鉴权之前就可交互）。
  bindTapTelemetry();
  // ⚠️ 先把 tab 渲染出来、再把监听**绑上**（都放在鉴权之前）。原来监听绑在 `requireFeishuAuth`
  //    之后，而 `/me` 一返回 401 就在那里面抛了错，这一句永远走不到 —— 现象正是她遇到的
  //    「工作台启动失败：请求失败（401）」＋ tab 点了没反应。
  //    绑在这里之后，鉴权失败时页面仍然是可交互的（各模块自己会提示取不到数据）。
  const deepLink = readDeepLink();
  renderMainTabs();
  // ⭐ 2026-11-17：深链点名了真实存在的 module ⇒ 从那一栏开始（page/product 交给领域模块）。
  if (deepLink.module && modules.has(deepLink.module)) initialModule = deepLink.module;
  bindMainTabClicks();
  try {
    const ready = await requireFeishuAuth();
    if (!ready) return;
    // 角色权限在首次挂载前就位：卡片按 permission 过滤，避免先显示后消失。
    window.__WORKBENCH_ACTOR = await loadWorkbenchActor();
    activateModule(initialModule, { deepLink });
    startNotificationWatcher();
    // 9 点后的考勤弹窗：不阻塞首屏；失败静默（弹窗模块自己兜住）。
    void maybeShowAttendancePrompt();
  } catch (error) {
    showPageError(`工作台启动失败：${describeError(error)}`);
    // 401 已经在 requireFeishuAuth 里自动跳登录了；这里是兜底（跳不过去 / 403 账号
    // 未被授权 / 网络错误）——至少给她一个能点的「去登录」，而不是死在这一屏。
    showLoginButton();
  }
}

start();
