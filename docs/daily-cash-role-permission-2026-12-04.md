# 每日现金：只给「结算人」角色（2026-12-04）

> 业务负责人 2026-12-04：每日现金板块分角色，严格只给「结算人」；管理员也不放行。

## 权限

权限矩阵新增：

```js
'sales.dailyCash.read': [ROLES.SETTLEMENT]
```

- 角色来自花名册 → 角色管理；
- 一人多角色取并集（例如「店员 + 结算人」可见）；
- 管理员 / 店员 / 考勤人默认不可见。

## 三处生效

1. **导航卡**：`config/domains.js` 的每日现金卡带 `permission`；工作台启动读 `/api/workbench/staff/me`，无权限直接不渲染；
2. **接口**：`GET/POST /api/workbench/sales/daily-cash` 加 `requirePermission`，直接调也 403；
3. **独立页**：直接打开 `sales-daily-cash.html` 时先查权限，无权限只显示「每日现金只对结算人开放。」，不挂载页面。

## 判据

- `test/staffMultiRole.test.js`：结算人通过；管理员 / 店员 / 考勤人拒绝；多角色并集；
- `test/e2e/daily-cash-permission.spec.js`：结算人可见、店员/管理员不可见、非结算人直接打开独立页只见无权限提示；
- `test/e2e/workbench.spec.js` 原有每日现金用例继续通过。
