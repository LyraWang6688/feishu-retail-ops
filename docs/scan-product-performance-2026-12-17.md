# 裸扫码页「货品表现」（2026-12-17）

> 业务负责人：「在分析里增加一个…叫做货品表现，用于分析单个货品的采购销售表现」→ 后续确认：放在**裸扫码页**、**只给管理员**；后来确认单品 `/r` 与货品组 `/g` 共用一份 viewModel + 渲染 + CSS，取数由 resolver 分。

## 口径（业务负责人确认）

- 入口：`/r/{productRecordId}` 的库存裸扫码页 + 裸扫 `/g/{groupId}` 的货品组库存页；带 `?from=sales` 等成员选择（picker）页不加。
- 权限：`scan.productPerformance.read`，只给管理员；服务端判断——非管理员不读取、不返回、HTML 里没有这块。
- 六个指标直接读「货品信息」公式字段：`采购数量`、`销售数量`、`累计成本`、`累计销售`、`盈亏判断`、`盈亏平衡数`。
  - 当前公式：销售数量 = 库存流水（按 record ID 匹配）Σ销售减少−Σ销售增加；采购数量 = Σ采购增加−Σ采购减少。
  - 累计成本 = (库存数量 + 销售数量) × 成本；累计销售 = 已交付明细的实收金额合计；盈亏判断按两者比较；盈亏平衡数 = 累计成本 ÷ 单价。
- **尺码表现**（柱状图）：库存流水里用公式列 **`record ID` = 货品记录ID** 匹配；只看 `库存行为` 完全等于 `销售减少`/`销售增加`；`净销量 = 销售减少 − 销售增加`；按尺码从数字小到大；没有尺码的归「未标尺码」。页面是竖向柱状图：横轴尺码、柱高数量、柱顶 `N 双`、右侧合计；不再显示两列表格、`净销量 = …` 提示句和底部公式脚注。
- 必须 **fresh read**（`getFresh` / `listByFilterFresh`）：货品信息的公式刚改时，本地镜像可能还是旧结果，不能拿旧值显示。

## 设计（共用一套渲染）

- 前端只认一个数据模型 `{ metrics, sizeSales }`；`views/scanPage/productPerformance.js` 的 `productPerformanceHtml` 只渲染这一份。
- `services/scanProductPerformanceService.js`：
  - `getForProduct(id)`：fresh 读该货品字段，直接放 6 个公式值；库存流水按 record ID 聚合。
  - `getForGroup(group)`：成员 record ID 去重 → 4 个可加指标求和（采购数量/销售数量/累计成本/累计销售）；盈亏判断用汇总值重新比；盈亏平衡数 = 汇总累计成本 ÷ 货品组.单价；尺码流水把成员合并后按尺码相加。
- 配置：`config/scanProductPerformance.js`（指标 label/字段/聚合方式/格式、尺码行为字段名与文案）；`config/permissions.js` 新增权限；`views/scanPage/styles` 的共享样式在 `PRODUCT_PERFORMANCE_STYLE`。
- 页面位置：`/r` 的货品身份卡下面；`/g` 的组头下面、成员库存列表上面。
- 预览：`docs/prototypes/product-performance-preview-2026-12-17.html`（用真实货品 89975 的实时值）。

## 测试

- `test/scanProductPerformance.test.js`：权限矩阵；六字段直读；组聚合/派生；按 record ID 尺码净销量；fresh 读调用；共享 HTML 渲染；/r 管理员有卡且店员/销售领域不读；/g 管理员有卡且店员/选择页不读。
- 全量 `pnpm test`（2026-12-17）：2923 tests，2922 pass，1 skip，0 fail。
- `size:check`、`observability:events:check`、`git diff --check` 通过。
