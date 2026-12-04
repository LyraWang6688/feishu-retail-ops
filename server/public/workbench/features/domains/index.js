import { domainById } from '../../config/domains.js';
import { escapeHtml } from '../../core/formatters.js';
import { showPageError } from '../../core/ui.js';
import { createInventoryAdjustmentModule } from '../inventory/adjustment.js';
import { createInventoryLedgerModule } from '../inventory/ledger.js';
import { createSalesQueryModule } from '../sales-query/index.js';
import { createOrdersModule } from '../orders/index.js';
import { createScanCardsModule } from '../scan/launch.js';
import { domainPageHtml, domainSubTabsHtml, resolveTabClick } from './nav.js';
import { bindDomainAction } from './dataConfigAction.js';
import { createProductProfileModule } from './productProfile.js';
import { createSupplierBalanceModule } from './supplierBalance.js';
import { createCustomerFundsModule } from './customerFunds.js';
import { createLabelPrintHubModule } from '../labels/hub.js';
import { createAnalysisHubModule } from '../analysis/hub.js';

/**
 * ⭐⭐ 工作台**领域 tab** 的骨架（业务负责人 2026-10-09 定的最终结构）。
 *
 * 一个领域 = 一个一级 tab = **若干子页面**（清单在 `config/domains.js`，本文件只负责画与切换）：
 *   | Tab  | 子页面                                                        |
 *   | 销售 | 订单列表 · 销售查询（直跳）· 往来款（占位）                      |
 *   | 库存 | 手工调整 · 库存流水                                           |
 *   | 采购 | 订单列表（占位）· 供应商往来款（占位）                            |
 *   | 货品 | 货品上新（直跳）· 标签打印                                     |
 *   ⚠️ **2026-10-12**（业务负责人）：① 销售不再有「销售建单」、库存不再有「单款查询」、
 *      采购不再有「验收到货」——**都是只删工作台入口**，后端链路一条没删
 *      （见 `config/domains.js` 里各自的注释）；② 「货品上新 / 配品」**点一次就到**
 *      她配的外链（下面的点击处理 + `nav.js` 的 `resolveTabClick`）。
 *
 * ⚠️ **一个字节的业务逻辑都不在这里**：每个子页面要么是**既有模块**（订单列表 / 库存手工调整 /
 *    查询外链卡），要么是一个"把编号交给既有页面"的小入口（见 `pages.js`）——
 *    她说的「点击的按钮不同，触发的逻辑就不一样」由**既有业务处理层**决定，不在这里重写。
 *
 * ⚠️ 子 tab 的标记刻意用 `data-domain-page`（**不是** `data-subtab`）：
 *    内嵌的「订单列表」「库存手工调整」模块自己也用 `data-subtab` 做**它们内部**的子 tab，
 *    两边混用的话，点它们内部的子 tab 会把领域页切走（真踩过的坑）。
 */

export function createDomainModule(domainId) {
  const domain = domainById(domainId);
  const state = {
    container: null, active: domain.pages[0].id, mounted: new Set(),
    orderModules: new Map(), labelPrintModules: new Map(),
  };

  const hostOf = (pageId) => state.container?.querySelector(`[data-domain-host="${pageId}"]`);

  /**
   * 2026-11-19：所有内页不再提供「返回」按钮后，当前 active 子 tab 再点一次
   * 必须能把该页重置回第一屏（货品资料四张卡 / 库存手工调整卡片 / 配置审计卡片）。
   * 用 remount 而不是每个模块各写一份 reset：overlay、表单临时态都会被清掉。
   */
  function resetPage(pageId) {
    const page = domain.pages.find((item) => item.id === pageId);
    const host = hostOf(pageId);
    if (!page || !host || !state.mounted.has(pageId)) return false;
    state.mounted.delete(pageId);
    state.orderModules.delete(pageId);
    state.labelPrintModules.delete(pageId);
    host.innerHTML = '';
    activate(pageId);
    return true;
  }

  function activate(pageId) {
    const page = domain.pages.find((item) => item.id === pageId) || domain.pages[0];
    const previous = state.active;
    state.active = page.id;
    state.container.querySelectorAll('[data-domain-page]').forEach((tab) => {
      const on = tab.dataset.domainPage === page.id;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
    });
    state.container.querySelectorAll('[data-domain-host]').forEach((host) => {
      host.classList.toggle('hidden', host.dataset.domainHost !== page.id);
    });
    showPageError('');
    // 2026-11-09（业务负责人）：切走再回到订单列表时，回到三张入口卡，
    // 不要保留上次点开的「草稿单」占位屏。必须放在 mounted 早退之前。
    if (page.kind === 'orders' && previous !== page.id) {
      state.orderModules.get(page.id)?.resetToCards();
    }
    // 标签打印：切走再回来 / 从动作页返回，都回到一级「标签二维码 / 销售凭证」。
    const previousPage = domain.pages.find((item) => item.id === previous);
    if (previousPage?.kind === 'label-print' && previous !== page.id) {
      state.labelPrintModules.get(previous)?.resetToCards?.();
    }
    if (state.mounted.has(page.id)) return;
    state.mounted.add(page.id);
    const host = hostOf(page.id);
    if (!host) return;
    // 两个"既有模块"直接挂进来（切回来时不用重挂 —— 状态留在模块自己那儿）。
    // ⭐ 2026-10-10：「验收到货」走的就是下面这条 —— 它是**独立子页**（`kind: 'orders'` /
    //    `mode: 'purchase'`），点一下子 tab 换一屏；**不是**在报货那一页下面展开
    //    （她真机反馈：「不应该是一点完之后在同一个 tab 页里下面出现」）。
    // ⭐「扫一扫」是一屏独立页面（kind: 'scan'）—— 复用既有机制，不动别的 kind ✓
    if (page.kind === 'scan-cards') return void createScanCardsModule(page).mount(host);
    if (page.kind === 'analysis-hub') return void createAnalysisHubModule(page).mount(host);
    if (page.kind === 'orders') {
      let module = state.orderModules.get(page.id);
      if (!module) {
        module = createOrdersModule({ mode: page.mode });
        state.orderModules.set(page.id, module);
        module.mount(host);
      }
      return;
    }
    if (page.kind === 'inventory-adjustment') return void createInventoryAdjustmentModule({ initialProductId: state.initialProductId, returnTo: state.returnTo }).mount(host);
    if (page.kind === 'inventory-ledger') return void createInventoryLedgerModule().mount(host);
    if (page.kind === 'sales-query') return void createSalesQueryModule().mount(host);
    if (page.kind === 'product-profile') return void createProductProfileModule().mount(host);
    if (page.kind === 'supplier-balance') return void createSupplierBalanceModule().mount(host);
    if (page.kind === 'customer-funds') return void createCustomerFundsModule().mount(host);
    if (page.kind === 'label-print') {
      let module = state.labelPrintModules.get(page.id);
      if (!module) {
        module = createLabelPrintHubModule();
        state.labelPrintModules.set(page.id, module);
        module.mount(host, page);
      }
      return;
    }
    // ⭐ 2026-10-15（她：「配品就是走表单了」）：`kind:'accessory'` 那条分派**整段删除** ——
    //   「配品」现在是一张**直跳页**（`kind:'links'` + `directJump:true`，见 `config/domains.js`），
    //   点一下直接打开飞书表单，**工作台不再有自建的配品面板** ✓
    host.innerHTML = domainPageHtml(page);
    // ⭐ 只有 action-cards 页需要绑动作（按钮卡：货品资料 → 同步样例图 / 数据配置 → 券目录同步）
    if (page.kind === 'action-cards') bindDomainAction(host);
    return undefined;
  }

  return {
    /** 一级 tab 再点一次：重置当前子页（无返回按钮后的统一退出路径）。 */
    reset() { return resetPage(state.active); },
    mount(container, initial = {}) {
      state.container = container;
      // ⭐ 2026-11-17：深链可以点名子页与货品（扫码页「库存调整」按钮）。
      //   只认 domain.pages 里真实存在的 page；认不出就回落到第一个子页（与改动前一致）。
      const wantedPage = domain.pages.find((item) => item.id === String(initial.page || '').trim());
      state.active = wantedPage ? wantedPage.id : domain.pages[0].id;
      state.initialProductId = String(initial.productId || '').trim();
      const returnTo = String(initial.returnTo || '').trim();
      state.returnTo = /^\/(g|r)\//.test(returnTo) ? returnTo : '';
      // ⭐ 2026-10-10（业务负责人真机反馈：「我已经点到了采购，直接出来报货、退货、到货就行，
      //    下面的这些文字解释就不用了」）⇒ **一级领域的大标题与它下面那行描述整行删掉**：
      //    一级 tab 上已经写了领域名，页内再写一遍就是"说明书"。
      //    她要留的只有**子 tab + 卡片 + 按钮**（下面那些）。见 `test/workbenchNoManualText.test.js` AC1。
      // ⭐⭐ 2026-10-13 晚（她：「面板里那个「扫一扫」小标题 + 空框也要去掉」✗）：
      //    **只有一个子页的领域**（= 「扫一扫」）不再画子 tab 条 —— 那条「扫一扫」小标题
      //    在一级 tab 上已经写了（她要的是**面板真空** ✓）。
      //    ⚠️ 其余领域（销售 / 库存 / 采购 / 货品，都是多子页）**一个字不变** ✓
      const subTabsHtml = domain.pages.length > 1
        ? `<div class="sub-tabs" data-view="domain-subtabs">${domainSubTabsHtml(domain, state.active)}</div>`
        : '';
      container.innerHTML = `
        <section class="panel">
          ${subTabsHtml}
          ${domain.pages.map((page) => `<div class="sub-panel${page.id === state.active ? '' : ' hidden'}" data-domain-host="${escapeHtml(page.id)}"></div>`).join('\n          ')}
        </section>`;

      container.addEventListener('click', (event) => {
        const tab = event.target.closest('[data-domain-page]');
        if (tab) {
          const page = domain.pages.find((item) => item.id === tab.dataset.domainPage) || domain.pages[0];
          // ⭐ 2026-10-12（业务负责人）：「点击了『销售查询』这个按钮之后，**系统可以直接自动跳转**……
          //    **不需要让我再去点一下那个消息查询的卡片**」⇒ 配了 `directJump` 的子 tab **一次点击就跳走**
          //    （目标 URL 全部来自配置；空 href 不产生目标 ⇒ 回落到切页 + 不可点卡片，没有死链）。
          const action = resolveTabClick(page);
          if (action.jump) return void window.location.assign(action.jump);
          // 当前子 tab 再点一次 = 退出内页、回到本页第一屏。
          if (page.id === state.active && state.mounted.has(page.id)) {
            resetPage(page.id);
            return undefined;
          }
          activate(action.activate);
          return undefined;
        }
        // 「跳到本 tab 里的另一个子页」（由 `data-jump` 卡片触发的老路，机制保留）
        const jump = event.target.closest('[data-jump]');
        if (jump) return activate(jump.dataset.jump);
        return undefined;
      });

      activate(state.active);
    },
  };
}
