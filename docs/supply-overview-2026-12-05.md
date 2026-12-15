# 供应总览（2026-12-05）

> ⚠️ 2026-12-15：自研供应总览已删除，工作台「供应总览」子 tab 现在直接外链 BaseVibe 页面：
> https://scnzoiwpgxik.feishuapp.cn/basevibe/shrcnsQOxVe44qxA7NSax77ygfd
> 下文仅为当时自研实现的口径记录（历史）。

> 业务负责人 2026-12-05 确认：供应总览做**采销对比**，四个指标
> **总采购 / 净采购 / 总销售 / 净销售**（金额 + 数量），支持日 / 周 / 月 / 季 / 年。

## 一、口径

| 项目 | 口径 |
| --- | --- |
| 采购日期 | **到货日**（金额在验收时才有；报货日金额会缺） |
| 销售日期 | **交付日** |
| 退货日期 | **退货发生月**，不回冲原单月 |
| 数量 | 库存流水四行为：采购增加 / 采购减少 / 销售减少 / 销售增加 |
| 金额 | 采购主表 / P交易明细 / 销售明细 / S交易明细 |
| 供应商 | 采购按批次供应商；销售按货品供应商；拿不到归「未分类」 |

四个指标：

```text
总采购 = 采购增加
净采购 = 采购增加 − 采购减少
总销售 = 销售减少
净销售 = 销售减少 − 销售增加
```

金额同构：

- 总采购金额 = 入库批次「货单金额」（按到货日）
- 净采购金额 = 总采购金额 − 采购退货批次金额（按退货月）
- 总销售金额 = 销售明细原销售金额（含后来退货的原单，按交付日）
- 净销售金额 = 总销售金额 − 退货原金额（按退货月）
- **退款金额单独列**，不参与净销售（避免和「退货原金额」混在一起）

## 二、生产数据实测（2026-11-01 ~ 12-04，只读）

| 指标 | 金额 | 数量 |
| --- | ---: | ---: |
| 总采购 | ¥16,692 | 211 双 |
| 净采购 | ¥15,352 | 198 双 |
| 总销售 | ¥42,046 | 272 双 |
| 净销售 | ¥39,193 | 249 双 |
| 其中退货 | 采购 ¥1,340 / 销售 ¥2,852.8 | 13 / 23 双 |
| 退款 | ¥666（6 笔） | — |

数量与库存流水完全对上：采购增加 211、采购减少 13、销售减少 272、销售增加 23。
手工调增 / 调减、转样品 / 转门盒一律不计入。

## 三、接口

`GET /api/workbench/purchase/supply-overview?granularity=month&from=YYYY-MM-DD&to=YYYY-MM-DD`

- `granularity`：`day|week|month|quarter|year`，默认 `month`；
- `from/to` 缺省时按粒度给默认区间（日 30 天 / 周 12 周 / 月 12 月 / 季 8 季 / 年 5 年）；
- 返回 `buckets`（每桶四指标）、`totals`、`suppliers`、`refunds`、
  `reconciliation`（单据数量 vs 流水数量）、`missing`。

## 四、页面

分析 → 供应分析 → 供应总览：

```text
[日][周][月][季][年]  开始 ~ 结束  [查询]
总采购 ¥… · N 双     净采购 ¥… · N 双
总销售 ¥… · N 双     净销售 ¥… · N 双
其中退货：采购 … / 销售 …；退款 …（不参与净销售）
[总/净切换] [金额/数量切换]
[趋势：采购 vs 销售]
[供应商表：总/净采购、总/净销售、退货、净销售/净采购]
[对账提示 + 未分类/未匹配退货提示]
```

## 五、实现落点

| 层 | 文件 |
| --- | --- |
| 口径配置 | `server/src/config/supplyOverview.js` |
| 聚合服务 | `server/src/services/supplyOverviewService.js` |
| 路由 | `server/src/routes/workbench/supplyOverview.js`（从 purchase.js 拆出，主文件 ≤800 行） |
| 前端配置 | `server/public/workbench/config/supplierBalance.js` |
| 前端模块 | `server/public/workbench/features/domains/supplyOverview.js` |
| 样式 | `server/public/workbench/features/domains/domains.css` |
| 测试 | `server/test/supplyOverviewService.test.js` · `server/test/supplyOverviewRoute.test.js` · `test/e2e/workbench.spec.js` |

## 六、已知边界

1. **不是同批口径**：同期销售可能来自旧库存，销进比只能叫「同期销售额 ÷ 同期采购额」，不是这批货的进销比。
2. **60 个货品没挂供应商**（728 个里 8.2%）：销售/采购掉进去时保留「未分类」，不悄悄合并。
3. **销售退款**只作说明行，不参与净销售；净销售按退货原金额扣。
4. **销售退货匹配**：用库存流水「销售增加」的关联销售单 + 货品 + 尺码去匹配原销售明细；匹配不到时金额未计入，并返回 `missing.unmatched_sales_returns`。
5. **日期范围**：日粒度最大 400 桶 / 3660 天；超过直接 400，不把页面拖死。
