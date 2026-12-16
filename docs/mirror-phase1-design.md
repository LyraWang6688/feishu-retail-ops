# 本地镜像（v2 全量版）：读本地、写飞书

> 起因：2026-12-13 飞书接口月配额用尽（1,000,011 / 1,000,000，错误码 99991403）。
> 业务负责人确认：**读全部走本地镜像，写仍直写飞书多维表格**；Phase 1 + Phase 2 一起上。

## 1. 目标

- 所有**读**操作走本地 SQLite，飞书 API 只承担**写**与人工入口
- 调用量从每天数万降到每天几百（写 + 事件回读 + 每日校对）
- 页面、扫码、分析全部变快（本地毫秒级）
- 飞书 Base 仍是唯一事实源：你在 Base 改、用表单、看视图，能力不变

## 2. 架构

```
飞书多维表格（唯一事实源）
   │ ① 事件订阅 bitable.record.changed（官方：事件订阅不计入调用量）
   │ ② 每日一次全量校对
   ▼
本地镜像 data/mirror/*.json（内存索引 + 原子写盘；无新依赖）
   ▲            │
   │ 写成功后回写 │ 读（0 飞书调用）
gateway ────► 扫码页 / 工作台 / 销售分析 / 供应 / 库存 / 售后 / 客户往来
   │
   └─ 写：仍走 feishuWriteScheduler → 飞书
```

> **存储选型说明**：CI 跑 Node 20（`node:sqlite` 从 22.5 才有），因此用**本地文件存储**：
> 每张表一个 `data/mirror/<table>.json`，进程内内存索引 + 变更后原子写盘。
> 规模只有 MB 级，读是内存查表（毫秒），不引第三方依赖；后续要换 SQLite 只需替换存储层。

## 3. 镜像表与字段（18 张）

> 只镜像**读取需要的字段**；附件字段不镜像（需要时按 token 现取）；
> 关联字段保存原始 `[{record_ids:[...]}]` 形状，读服务转换逻辑不变。

### Phase 1 · 配置与库存（7 张）

| 表 | 字段 | 不镜像 | 用途 |
|---|---|---|---|
| product 货品信息 | itemNo, number, color, price, cost, status, delisted, supplier, category, createdAt | sampleImage, tagQrCode, newStaff, completeness, tagCompleteness, sampleImageSynced | 扫码/下拉/搜索 |
| color 颜色管理 | name | — | 颜色 |
| sizeManagement 尺码管理 | size | — | 尺码 |
| liveInventory 实时库存 | stockKey, product, size, state, season, category, updatedAt | warehouseStaff, operationItemKey, recordId | 扫码查库存/库存分析/状态调整 |
| supplier 供应商管理 | name, accessorySupplier | — | 采购/配品 |
| paymentMethod 支付方式管理 | name, voucher, enabled | salesAmount | 资金页 |
| behavior 行为管理 | name, code, stockDirection, moneyDirection, enabled | — | 交易类型/库存行为 |

### Phase 2 · 事务表（11 张）

| 表 | 字段 | 不镜像 | 用途 |
|---|---|---|---|
| salesEntry 销售主表 | orderNo, sender, afterSalesBy, recordedAt, writeStatus, gift, remark, afterSalesCount, afterSalesType, totalAmount, accessory, accessoryAmount, salesDetails(关联), paymentRecords(关联) | — | 订单卡/分析/交割/确认单 |
| salesDetail 销售明细 | detailId, product, size, soldAt, deliveredAt, salesEntry, fulfillmentStatus, actualAmount, stockQuantity, listUnitPrice, tradeType | recordId(公式) | 明细/数量/售后/预定 |
| paymentRecord S交易明细 | salesEntry, method, tradeDirection, amount, status, receiptId, receivedAt, createdAt | — | 营收/退款/留存/交割付款 |
| purchaseOrderBatch 供应主表 | batchNo, behavior, reportedBy, acceptedBy, createdAt, arrivalDate, supplier, quantity, purchaseType, actualQuantity, actualAmount, returnReason, details(关联), inventoryLedger(关联) | document, counterpartyDocument, documentSync | 采购预览/验收/分析 |
| purchaseRequest 鞋类采购明细 | batchNo, product, size, quantity, supplier, detailId | idempotencyKey | 采购明细/验收 |
| inventoryLedger 库存流水 | product, size, quantityChange, behavior, ledgerCreatedAt, salesDetail, purchaseBatch, operator, stockKey | — | 库存分析/变动分析 |
| afterSalesLedger 售后流水 | requestId, afterSalesType, completedAt, salesEntry, originalDetail, moneyAction, moneyRecord, newDetail, diffAmount, afterSalesBy, dataSource, remark | — | 售后明细/分析 |
| customerFunds 客户资金往来 | customer, contact, salesEntry, transactionId, source, occurredAt, sTransaction, paymentStatus, originalAmount, openAmount, openingBalance, settleStatus, settledAt, businessType, purchaseContent | — | 客户往来 |
| accessory 其他配品明细 | name, enteredBy, price, cost, isGift, stockQuantity | sampleImage, sampleImageSynced | 配品下拉/赠品 |
| accessoryPurchaseDetail 配品采购明细 | detailId, batchNo, supplier, accessory, specification, acceptanceStatus, quantity | — | 配品验收 |
| giftRecord 赠品记录 | 按现有读代码所用字段（实现时以 `giftRecordService` 读取为准） | 附件 | 赠品明细 |

> ⚠️ `giftRecord` 的字段清单在实现 PR1 时按 `giftRecordService` 实际读取字段补齐，不猜。

## 4. 关键难点：`listByFilter` 本地化

分析页大量使用筛选读（日期区间/单号等）。镜像必须能在本地解释这些公式。

**只支持我们代码自己生成的公式形状**（不允许任意公式）：

```
AND(cond, cond, ...)
OR(cond, ...)
CurrentValue.[字段] = "文本"
CurrentValue.[字段] >= "YYYY-MM-DD"      （日期字段按毫秒比较）
CurrentValue.[字段] <  "YYYY-MM-DD"
CurrentValue.[字段] >= 数字                （数值字段）
```

- 解析失败/不认识的形状 ⇒ **记 warn 并回退飞书直读**（结果一定对，只是费配额）
- 字段类型表（日期 / 数值 / 文本）随镜像表一起登记，不靠猜
- 判据：同一批数据，本地筛选结果与飞书完全一致（含边界日）

## 5. 同步三道

### ① 事件订阅（实时，主要来源）

- 复用 `routes/larkEvents.js` 的 `bitable.record.changed` 入口
- `record_created/updated` → 按 id 读一条（1 次调用）→ upsert
- `record_deleted` → 标记删除（0 次调用）
- 只处理镜像白名单表；幂等（按 table_key + record_id）

### ② 写后回写（实时）

- gateway create/update/delete 成功后，用写入值直接 upsert / 标记删除（0 次额外读）

### ③ 每日全量校对（兜底）

- 每天低峰对 18 张表全量比对，修正多/少/不一致
- 估算：18 张表 × 平均 3~5 页 ≈ 60~100 次/天

## 6. 读切换（只改 gateway）

| 方法 | 镜像命中 | 未命中/关闭 |
|---|---|---|
| listAll | 本地全量 | 飞书 |
| getBatch / get | 本地按 id | 飞书 |
| listByFilter | 本地解析 + 筛选 | 不认识 ⇒ 飞书 |
| create/update/delete | 不经过 | 飞书 + 成功后回写 |

## 7. 开关与回退

```
MIRROR_ENABLED=false                  # 总开关，关掉 = 与现状逐字一致
MIRROR_DIR=data/mirror
MIRROR_TABLES=<默认 18 张>            # 可缩小范围灰度
MIRROR_FULL_SYNC_HOUR=3               # 每日校对（上海时间）
MIRROR_FULL_SYNC_ON_START=true        # 启动时若镜像为空则全量
```

- 任何异常（DB 打开失败 / 表未登记 / 公式不认识）⇒ 自动回退飞书，不抛错给用户
- 回退记日志 `mirror.fallback`（带原因）

## 8. 监控

- 事件：`mirror.sync.applied` / `mirror.sync.failed` / `mirror.full_sync.completed` / `mirror.fallback` / `mirror.write_through`
- 指标：各表行数、`last_full_sync`、`last_event_at`、每日回退次数

## 9. 判据（能真红）

- AC-MIR-1：`MIRROR_ENABLED=false` ⇒ gateway 调用序列与现状逐字一致
- AC-MIR-2：写入成功后镜像可读到同一条（0 额外调用）
- AC-MIR-3：事件 updated 后本地读到新值；重复事件幂等
- AC-MIR-4：listByFilter 日期区间与飞书结果一致（含边界日、含空字段行）
- AC-MIR-5：不认识的公式 ⇒ 回退飞书一次且结果正确
- AC-MIR-6：每日校对修正多/少/不一致三种差异
- AC-MIR-7：关掉镜像后，页面/扫码读走飞书（行为与今天一致）

## 10. 实施顺序（3 个 PR）

| PR | 内容 | 估时 |
|---|---|---|
| PR1 | 镜像库 + schema + upsert/query + 字段类型表 + 单测 | 1.5 天 |
| PR2 | gateway 读切换（listAll/get/getBatch）+ 开关 + 回退 + 单测 | 1 天 |
| PR3 | listByFilter 公式解释器 + 事件订阅 + 写后回写 + 每日校对 + 单测 | 2.5 天 |
| 上线 | 1/1 额度恢复 → 全量建镜像 → 开开关 → 观察一天 → 停用快照 | 0.5 天 |

## 11. 风险

| 风险 | 对策 |
|---|---|
| 公式/lookup 值短暂偏旧 | 事件回读 + 每日校对 |
| 筛选公式不识别 | 回退飞书，日志可查 |
| 本地库损坏 | 删除 data/mirror 重建（首次全量） |
| 首次全量耗时 | 低峰执行、限速、失败可续 |
| 事件漏推 | 每日全量校对 |

## 12. 与快照的关系

镜像上线后，`liveInventory` 直接读本地 SQL（毫秒），**扫码页 30 秒定时快照整体退场**：
删定时器、删整表刷新；扫码查库存 = 本地查询（0 飞书调用）。

## 13. 2026-12-16 修复：全量对账清残留 + 事件回读乱序

- **现象**：2026-12-14 14:58:12 采购批次 `reczz28kT3EnbF84`（三星-20261212-0001）被删除后，14:58:17 一条早先 `record_edited` 的慢回读把该行 upsert 回镜像；每日全量只 upsert，清不掉。
- **全量对账**：`mirrorStore.reconcile(tableKey, rows, beforeRevs)` 以飞书本次 `rows` 为准补齐 / 更新 / **删除本地多出的行**；`beforeRevs` 是 listAll 前的本行版本快照，读取期间版本变过的行本轮跳过（不误删并发新写入、不拿旧快照覆盖新值）。
- **事件回读排队**：`sync.js` 用 `KeyedSerialQueue` 按表串行（按 mirror 实例挂 WeakMap，调度器与 larkEvents 各自 createMirrorSync 也共用同一张队）；回读 await 前记 `revisionOf`，回来发现版本变了（写后回写 / 新事件）就丢弃这次结果。
- **日志**：`mirror.full_sync.completed` 增加 `pruned` / `skipped`；`mirror.sync.applied` 增加 `stale_skipped`（有才带）。
- **测试**：`server/test/mirrorReconcileRace.test.js` AC-MIR-31..35。
