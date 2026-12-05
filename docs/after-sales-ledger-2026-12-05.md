# 售后流水（独立 Base 表）

日期：2026-12-05

## 定位

「售后流水」是售后动作的独立台账：**一行 = 一次售后动作 = 一双原鞋**。
退货 / 换货共用一张表，用「售后类型」（关联「行为管理」）区分。

用途：

- 销售分析的「售后情况」按这张表展示到具体鞋；
- 不再从 S交易明细 / 销售明细反推配对；
- 保留原成交日、原成交金额、原货号/尺码，以及退款/留存/换货差价。

## 日期口径

- **查询区间**：`售后完成日`（售后任务完成那一刻，代码写入）；
- 表内展示：`原成交日` / `S收付日` / `换货新明细销售日`；
- 为什么不用原成交日做区间：今天退上个月卖的鞋，按今天查必须能看到。

## 三个精确关联

- `原销售明细` → 原鞋；
- `换货新明细` → 换到的新鞋（退货为空）；
- `S交易明细` → 退款 / 留存 / 差价那条钱款记录（无钱为空）。

## 写入

- 退货 / 换货异步任务业务写完后，`afterSalesLedgerService.recordFromExecution` 落一行；
- 幂等键 = `请求ID`：先按它回查，已有就复用；
- 流水写失败不把任务标成功，job 重试；业务写入本身也幂等；
- 线上写入 `数据来源=线上`。

## 补录

- 脚本：`server/scripts/backfill-after-sales-ledger.js`
- 默认干跑：

```bash
node server/scripts/backfill-after-sales-ledger.js
```

- 真写要显式 `--write`，并过 `assertWritableBase` 闸门；生产需 `FEISHU_ALLOW_PRODUCTION_WRITE=true`：

```bash
FEISHU_ALLOW_PRODUCTION_WRITE=true node server/scripts/backfill-after-sales-ledger.js --write
```

补录读取 `data/after_sales_returns` / `data/after_sales_exchanges` 的已完成任务；
按任务 `completed_at` 写售后完成日，按 `请求ID` 幂等，重复跑不会多行。

## 销售分析读取

- `afterSalesLedgerReadService.listByCompletedAt({ from, to, today })`；
- 过滤字段 = `售后完成日`，只读一张表 + Lookup；
- 返回每条：
  - `action` / `completed_at` / `order_no`；
  - `original`：原成交日、金额、货号、颜色、尺码；
  - `money`：资金处理、金额、方式、S收付日；
  - `exchange`：新货号、颜色、尺码、金额、差价；
- 概览逐条展示；流水为空/读失败时退回旧汇总。

## 配置

```text
FEISHU_V1_AFTER_SALES_LEDGER_TABLE_ID=<售后流水 table_id>
AFTER_SALES_LEDGER_RETURN_BEHAVIOR_CODE=SALE_RETURN
AFTER_SALES_LEDGER_EXCHANGE_BEHAVIOR_CODE=SALE_EXCHANGE
```
