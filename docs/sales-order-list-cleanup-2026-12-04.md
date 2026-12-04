# 旧销售订单列表死代码清理（2026-12-04）

> 业务负责人 2026-12-04：销售订单列表入口已下线，清理无人调用的旧代码。

## 删除

- `GET /api/workbench/sales/orders` 路由；
- `config/timing.js` 的 `orders.list` 打点；
- `features/orders` 的销售订单列表分支：三卡入口、草稿展开、售后扫码、首屏缓存（`readCachedOrders` / `writeCachedOrders` / `createFirstPaintLoader`）、`loadOrders` / `renderList`；
- `config/orders.js` 的 `ORDERS_API.orders`、`SALES_SECTIONS`、`SALES_DELIVERY_PAGE`、`SALES_CONFIRM_PAGE`、`AFTER_SALES_MANUAL_PAGE`；
- 只钉死上述死代码的测试：`workbenchFirstPaint.test.js`、`ordersTransientRetry.test.js`（HTTP 路由）、`requestTiming` 的 orders 用例、相关 e2e mock。

## 保留

- `SalesFollowupService.listOrders()` 与 TTL 缓存：确认单 `salesCorrectionService` 仍在用；
- `features/orders` 采购验收模式；
- `/api/workbench/sales/drafts` 与 `sales-drafts.html` 草稿独立页；
- `orders.css`（采购验收 + 草稿页）；
- 服务层性能 / 读路径 / 状态闸门用例。

## 结果

- 销售页面不再有订单列表入口；旧模块不再暴露销售分支；
- 采购验收、确认单、交割单、草稿单不受影响；
- 全量 Node：2898 条，2896 pass / 1 fail（A4 环境）；
- 本地 e2e：72 passed；
- `size:check` 绿；事件目录已重新生成。

## 二轮：架构重构后的残留

- 删除 `features/domains/index.js` 中已无配置页使用的四个分析模块 import / 分支（inventory-ledger / sales-query / supplier-balance / customer-funds）——它们现在只由分析 hub 挂载；
- 删除 `features/orders` 的旧销售订单首屏骨架选择器与销售专用 CSS（`.orders-sections` / `.orders-refreshing` / `.orders-section-*`）；
- 更新 `config/tabs.js` / `config/orders.js` 的过期注释；
- 采购验收、草稿页、确认单、分析页行为不变。
