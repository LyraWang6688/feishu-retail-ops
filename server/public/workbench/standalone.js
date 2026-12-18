import { requireFeishuAuth, showLoginButton } from './core/auth.js';
import { describeError, showPageError } from './core/ui.js';
import { createLabelPrintModule } from './features/labels/index.js';
import { createSalesVoucherModule } from './features/sales-voucher/index.js';
import { createSalesDailyCashModule } from './features/sales-daily-cash/index.js';
import { createAccessorySaleModule } from './features/accessory-sale/index.js';
import { createSalesDraftsModule } from './features/sales-drafts/index.js';
import { TAP_TELEMETRY } from './config/telemetry.js';
import { SALES_DAILY_CASH_TEXTS } from './config/salesDailyCash.js';
import { SUPPLIER_BALANCE_TEXTS } from './config/supplierBalance.js';
import { createSupplierBalanceModule } from './features/domains/supplierBalance.js';

// 独立页面注册表：key = 页面的 <body data-view="...">，value = 该页面的模块工厂。
//   label-print.html          → 货品 tab → 标签打印（**只读**实时库存+货品信息 → 40×30mm A4 标签 → 浏览器打印）
//
// ⚠️ 2026-10-08：「信息查询」两个板块（销售查询 / 库存查询）**就是飞书多维表格的外链卡**，
//    按她的口径「**我们不用自己搭建接口**」—— 所以这里**不再注册** `sales-query` / `inventory`
//    两个视图（它们对应的自建页面与接口已于同日删除）。**不为查询新增任何页面**。
//
// ⚠️ 2026-10-09：业务负责人点头删掉四个老页面（她的口径：**代码从仓库里删，不是隐藏**）——
//    `others.html`（「其它 / 历史功能」页）· `common.html`（老「信息录入 / 常用功能」首页）·
//    `purchase.html`（老「采购管理」页）· `purchase-return.html`（老采购退货独立页）。
//    ⇒ 这四个视图的注册与模块 import **一并删除**（页面都删了，注册留着就是死入口）。
//    ⭐ 功能一个都没丢：四个领域 tab（`config/domains.js`）上已经有等价入口 ——
//      采购 →「报货」/「退货」两个子页的飞书表单卡（「验收到货」是独立子页）、
//      库存 →「手工调整」、货品 →「标签打印」。
// ⚠️ 留下来的就是**这两个**独立页；两个都**保留**（她要的）。
const factories = {
  'label-print': () => createLabelPrintModule(),
  'sales-voucher-print': () => createSalesVoucherModule(),
  'sales-daily-cash': () => createSalesDailyCashModule(),
  'accessory-sale': () => createAccessorySaleModule(),
  'sales-drafts': () => createSalesDraftsModule(),
  'supply-payment': () => createSupplierBalanceModule(),
};

async function start() {
  // ⭐⭐ 2026-10-14 晚（埋点 P0 ⑤）：两个独立页（手工调整 / 标签打印）也接**同一套**上报 ——
  //   同一份客户端实现（`shared/ui-tap.js` 由 html 先加载）+ 同一份配置（`config/telemetry.js`）。
  //   🔴 埋点失败从不影响她操作（`try` 包住、静默）✓
  try {
    const reporter = typeof window === 'undefined' ? null : window.dshUiTap;
    if (reporter && typeof reporter.bind === 'function') {
      reporter.bind({
        path: TAP_TELEMETRY.path,
        page: TAP_TELEMETRY.page,
        formField: TAP_TELEMETRY.formField,
      });
    }
  } catch { /* 埋点失败静默 ✓ */ }
  try {
    const ready = await requireFeishuAuth();
    if (!ready) return;
    const view = document.body.dataset.view;
    // 2026-12-04：每日现金是角色页；无权限直接给明确提示，不让她看到半张空页。
    if (view === 'sales-daily-cash') {
      const response = await fetch('/api/workbench/staff/me', { credentials: 'same-origin', cache: 'no-store' });
      const body = response.ok ? await response.json().catch(() => null) : null;
      const permissions = Array.isArray(body?.actor?.permissions) ? body.actor.permissions : [];
      if (!permissions.includes('sales.dailyCash.read')) {
        showPageError(SALES_DAILY_CASH_TEXTS.noPermission);
        return;
      }
    }
    if (view === 'supply-payment') {
      const response = await fetch('/api/workbench/staff/me', { credentials: 'same-origin', cache: 'no-store' });
      const body = response.ok ? await response.json().catch(() => null) : null;
      const permissions = Array.isArray(body?.actor?.permissions) ? body.actor.permissions : [];
      if (!permissions.includes('purchase.payment.read')) {
        showPageError(SUPPLIER_BALANCE_TEXTS.noPermission);
        return;
      }
    }
    const factory = factories[view];
    if (!factory) throw new Error(`未知独立页面：${view}`);
    factory().mount(document.getElementById('standalone-host'));
  } catch (error) {
    showPageError(`页面启动失败：${describeError(error)}`);
    // 与 index.html 同一条兜底：401 会自动跳登录，其余失败（403 / 网络）至少给一个
    // 能点的「去登录」，别只留一句"启动失败"。
    showLoginButton();
  }
}

start();
