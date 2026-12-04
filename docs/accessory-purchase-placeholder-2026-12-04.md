# 供应「鞋类四按钮 + 配品」页（2026-12-04）

> 业务负责人 2026-12-04：供应录单改成两张整行宽卡 ——
> 鞋类 2×2（采购 / 验收 / 退货 / 货款）；配品的报货 / 验收先占位，业务还没想好。

## 前端现状

供应 → 录单卡片：

- 「👟 鞋类」整行宽卡，卡内 4 个按钮 2 行 2 列：
  - 采购 → `/workbench/procurement.html`
  - 验收 → `/workbench/purchase-acceptance.html`
  - 退货 → 领域扫码 `purchase_return`
  - 货款 → 既有采购货款表单
- 「🛒 配品」整行宽卡，两个按钮：**报货** / **验收**；
- 配品两个按钮当前都只显示占位提示：
  - 报货：`配品报货功能待建设`
  - 验收：`配品验收功能待建设`
- 配品**不跳页、不写库、不调用任何接口**。

## 配置

`config/domains.js` 的 `purchase-entry` 卡片：

```js
{ icon: '👟', title: '鞋类', fullWidth: true, actionColumns: 2, actions: [
  { label: '采购', href: '/workbench/procurement.html' },
  { label: '验收', href: '/workbench/purchase-acceptance.html' },
  { label: '退货', scanRealm: 'purchase_return' },
  { label: '货款', href: PURCHASE_TRANSACTION_FORM_URL },
] }
{ icon: '🛒', title: '配品', fullWidth: true, actions: [
  { label: '报货', notice: '配品报货功能待建设' },
  { label: '验收', notice: '配品验收功能待建设' },
] }
```

`features/scan/launch.js` 支持 `actionColumns: 2`（渲染 `entry-card-actions--two`），
`styles/base.css` 用 2 列 grid。

## 判据

- `test/e2e/accessory-purchase-placeholder.spec.js`：鞋类 2×2 顺序、配品两个按钮、各自提示。

## 后续

配品业务口径与数据落点未定；确定后再接「配品报货 / 验收」页面与写库。