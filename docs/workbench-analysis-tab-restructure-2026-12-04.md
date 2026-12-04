# 工作台 Tab 架构调整：分析 Tab 与单页化（2026-12-04）

> 业务负责人 2026-12-04：为了减少页面切换，把「创作」Tab 换成「分析」；
> 销售 / 供应 / 库存 / 分析都改成**单页、无子 Tab**；配置不动。

## 一级 Tab

```text
销售 · 供应 · 库存 · 分析 · 配置
```

## 各 Tab 内容

### 销售

直接一屏两列 9 张卡（列优先：左 5、右 4）：

```text
每日现金                鞋类销售·输入货号
鞋类销售·扫描二维码       售后单·输入货号
交割单                  草稿单
售后单·扫码二维码         确认单
配品销售
```

- 每日现金仍只对结算人显示；非结算人左 4 / 右 4；
- 草稿单改为独立页 `sales-drafts.html`；
- 订单列表子 Tab 删除。

### 供应

直接一屏卡片：鞋类（采购 / 验收 / 退货 / 货款，2×2）+ 配品（报货 / 验收，占位）。
「供应分析」「供应商名录」移出。

### 库存

直接挂库存调整模块（单双调整 / 当季调整 / 批量状态），不再有外层「手工调整」子 Tab；
「库存分析」移出。

### 分析

一屏 5 张卡：

```text
销售分析 · 供应分析 · 库存分析 · 客户往来 · 供应商名录
```

- 无子 Tab；
- 前 4 张点开后在同一个分析 Tab 内展开对应模块；
- 供应商名录是外链；
- 没有顶部返回按钮：再点一次一级「分析」Tab 回到 5 张卡（沿用库存交互）。

### 配置

保持现状。

## 代码

- `config/tabs.js` / `main.js`：creation → analysis；
- `config/domains.js`：销售/供应/库存单页化，分析 5 卡；
- `features/analysis/hub.js`：分析首页 + 同 Tab 内挂载；
- `features/scan/launch.js`：销售两列列优先布局、售后单扫码；
- `features/sales-drafts/index.js` + `sales-drafts.html`：草稿单独立页。

## 判据

- `test/e2e/analysis-tab-restructure.spec.js`：销售 9 卡 / 两列 / 左 5 右 4；分析 5 卡、点击展开、再点 Tab 回卡片；
- `test/e2e/workbench.spec.js`：五个 Tab、销售卡顺序、分析页、草稿独立页；
- `test/e2e/sales-query-tabs.spec.js` / `inventory-analysis-tabs.spec.js` / `customer-funds-summary.spec.js`：从分析 Tab 进入；
- `test/workbenchDomainScanMigration.test.js` / `inventorySubtabOrder.test.js`：结构哨兵。
