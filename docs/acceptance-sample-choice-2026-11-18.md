# 采购验收：本次入库尺码选样品（2026-11-18）

> 业务负责人 2026-11-18：点击「确认到货并入库」后，按本次实际到货数量弹窗；编号无库存、或已有库存但没有样品时，弹窗让她选一个本次入库尺码做样品。已有样品不弹，全部门盒。
>
> **2026-12-03 改口径（业务负责人逐字）**：「现在还是按照货品弹，不用按照货品组。但并不是弹窗里的每一个都必须要选样品……选不选样品不是必填项。比方说给我 5 个货品，我可以只选其中 4 个的样品，另一个不选，这样也是能提交的」
> ⇒ **选样品改为可选**：可以只选一部分，也可以一个都不选；没选的货品本次到货**全部按门盒入库、不建样品**。弹窗仍按货品弹，不做货品组判断。

## 1. 触发

- 点击「确认到货并入库」；
- 前端先做既有金额 / 数量 / 明细校验；
- 用 `arrivalSubmitLines()` 的结果（**数量 0 不提交**）判断候选；
- 只对 `needs_sample_choice = true` 的编号弹；
- 没有需要选的编号 ⇒ 直接提交。

## 2. 弹窗

- **一个弹窗分产品**，不是每产品各弹一次；
- 每个产品列出**本次到货数量 > 0** 的尺码；
- 每个产品**可以**选一个尺码，也可以不选；
- 不选也能点「确认入库」；没选的货品本次全部门盒；
- 取消 = 回验收页，不提交。

## 3. 判断口径

后端在验收明细接口一次读实时库存，按编号返回：

- `has_stock`：有没有任何实时库存记录；
- `has_sample`：有没有「样品」记录；
- `needs_sample_choice = !has_sample`。

所以：

- 无库存 ⇒ 弹窗（可选可不选）；
- 有库存但无样品 ⇒ 弹窗（可选可不选）；
- 已有样品 ⇒ 不弹，本次全部门盒。

## 4. 入库状态

- 选中尺码：第一双「样品」，其余「门盒」；
- 其他入库尺码：全部「门盒」；
- **没选样品的货品：本次到货全部「门盒」，不建样品**；
- 该编号已有样品：忽略选择，全部门盒；
- **采购验收不再有“没有选择就自动第一双样品”的旧规则**；
- 复用 `applyPurchaseBatch` 的库存写入与幂等，不新写状态机。

## 5. 幂等与校验

- 选择存进既有验收会话 `sample_choices`；
- 选择变化 ⇒ `submit_round` 增加 ⇒ 新 submitKey；
- 后端复核：**缺失允许**（没选 = 本次全门盒）；只有“选了但不在本次入库尺码” ⇒ 400 + 人话 + 零业务写入 + 不排后台；
- **不保留旧页面的“第一双自动样品”兼容**：没有 `sampleChoices` 的验收请求 ⇒ 允许，全部按门盒；
- 非采购验收的增加（例如销售退货回库）仍走通用兜底规则，不受本功能影响。

## 6. 文件

- `server/public/workbench/features/orders/sampleChoice.js`
- `server/public/workbench/features/orders/acceptanceDoc.js`
- `server/public/workbench/features/orders/index.js`
- `server/src/services/purchaseAcceptanceSampleService.js`
- `server/src/services/scanArrival/setScans.js`
- `server/src/services/purchaseArrivalConversationService.js`
- `server/src/services/inventory/purchaseBatch.js`
- `server/src/services/inventoryService.js`
- `server/src/routes/workbench/purchase.js`

## 7. 测试

- `test/purchaseAcceptanceSampleState.test.js`
- `test/sampleChoiceFrontend.test.js`
- `test/workbenchArrivalSetScans.test.js`（明细标志 / 不选或只选一部分都能提交 / 选了不在本次入库尺码才 400）
- `test/acceptInventoryBatchWrite.test.js`（指定尺码的状态分配 / 不选 ⇒ 全门盒 / 两个货品只选一个 ⇒ 只建一个样品）
