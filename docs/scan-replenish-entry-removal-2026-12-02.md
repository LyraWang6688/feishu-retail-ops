# 删除「单货品补货」扫码写入口 · 2026-12-02

> 依据：业务负责人 **2026-12-02** 确认「彻底删掉这段代码」。
> 前置：**2026-11-27** 补货扫码页整页退场（PR #1601 / 口径总账 R-49），当时**故意保留**了后端写库分支
> （原文：「采购页扫一扫与冻结写库件未动」）。本次是那一次的**收口**。

## 一、删之前的事实（为什么它不是"死代码"）

- `POST /r/{recordId}` 带 `action=replenish` **仍然会真的建一张采购申请**：
  路由只按 `action` 分派，**没有 realm / 页面校验**；写入口开关 `SCAN_REPLENISH_WRITE_ENABLED` 默认开。
- 有测试**真的 POST 它**并断言进写入口一次（`test/purchaseAmountRealmWiring.test.js` 的 AC-PAWIRE3）。
- 也就是说：**没有页面入口 ≠ 不可达**。旧页面缓存 / 手拼请求仍能触发。

## 二、删了什么

| 层 | 位置 | 内容 |
| --- | --- | --- |
| 路由 | `routes/scanPage/actionRoutes.js` | `action === actions.replenish` 分派分支 |
| 路由 | `routes/scanPage/handlers/purchase.js` | `handleReplenish`（约 100 行） |
| 路由 | `routes/scanPage/{index,helpers,setup,pageToken,flowHelpers,pages,posting}.js` | 接线 / 补货专属分支 / `parseReplenishEntries` |
| 写层 | `services/scanWrite/purchase.js` | `submitReplenish` / `replenishFingerprint` |
| 写层 | `services/scanWrite/createService.js` | 两个导出 ＋ 无人调用的 `taskIdFor` |
| 会话 | `services/scanSessionService.js` | `replenish` 会话块 / `completeReplenish` / `markReplenishFailed` |
| 校验 | `config/scanPurchaseEntryRules.js` | 补货那一档（只剩采购退货） |
| 配置 | `config/scanWrite.js` | 补货专属文案 / 事件名 / 表单字段名 / 上限（见下"没删"） |
| 渲染 | `views/scanPage/multiItemBlock.js` | `mode === 'replenish'` 那一档 |

## 三、**没删**的（都是活引用，删了就坏）

| 位置 | 为什么留 |
| --- | --- |
| `config/multiItemOrder.js` 的 `chains.replenish` | **工作台采购页**的链 id 就是它 |
| `SCAN_WRITE.replenish.behaviorCode / taskDir / taskIdPrefix / maxQuantity / defaultQuantity` | 多货品引擎与共享采购任务目录在读 |
| `SCAN_WRITE.session.replenishKeyPrefix` | `multiItemOrder` 的 orderKey 前缀 |
| `SCAN_WRITE.actions.replenish` / `requiredByRealm.replenish` | 兼容键（老 .env / 判据仍读；且"采购不写金额"这条口径还在） |
| `SCAN_WRITE.texts.replenishQuantityLabel` | **退货块**在用它当数量标签 |
| `SCAN_PAGE.REALM_SIZE_BEHAVIOR.replenish` | 退货块 `purchaseSizeLines` 的默认参数 |
| `ASYNC_JOB_TYPES.PURCHASE_REPLENISH` | 采购页提交的后台任务类型 |
| `config/supplierSplit.js` / `supplierSplitService.js` | 只用于**单组出图 / 文件名去重**；2026-12-04 起新计划不再冻结 `supplier_groups`，多供应商批次在写入口直接拒绝 |

## 四、判据变化（没有放宽，只有换方向）

- 补货「不填金额也能提交」⇒ 改为 **`action=replenish` 必须 400 ＋ 零写入**
  （`purchaseAmountRealmWiring` AC-PAWIRE3、`scanPurchaseAmountRequired` AC-PA3b）。
- 「采购不写发生金额」那条裁决**保留**，改钉在**采购页草稿 + 到货验收**
  （`scanPurchaseAmountRequired` AC-PA6）。
- 多货品的 N=1 / N>1 分流判据从补货夹具**迁到采购退货**（同一个引擎、同一套接线）。
- 会话键判据从「销售 / 补货 / 退货三把」改为「销售 / 退货两把」（补货链已不存在）。

## 五、验证

- `pnpm test` 全量（结果见 PR 说明）
- `pnpm run size:check`
- `pnpm run observability:events:check`（生成器已重跑：删除 4 个 `scan.purchase.*` 事件）

## 六、回滚

本删除**没有开关**。要恢复 = 从 git 历史取回（`git log -S 'submitReplenish'`），
连同 `actionRoutes` 的分派分支一起；**不要**只恢复一半（只恢复 handler 不恢复分派 = 死代码）。
