# 「交付日」由项目写入（2026-12-03）

> 业务负责人 2026-12-03：在「销售明细」新增**交付日**，要求**由项目来写**，
> 复用「收付日」的写法（事件发生那一刻，epoch 毫秒）。

## 字段事实（生产只读核对）

| 项 | 值 |
|---|---|
| 表 | 销售明细（`tblxW5WMKDULyolA`） |
| 字段 | 交付日（`fldXxsYtC8`） |
| 类型 | DateTime（type=5），格式 `yyyy/MM/dd HH:mm` |
| 自动填写 | **否**（`auto_fill: false`）——人工/代码写，不是飞书自动字段 |
| 历史值 | 业务负责人 **2026-12-03 本人已回填**；代码**不回填** |

## 写入点（三处，全部 epoch 毫秒）

1. **现货建单即已交付** —— `services/salesOrderService.js` 的明细 payload：
   `fulfillmentStatus === '已交付'` 时带 `deliveredAt: Date.now()`；
2. **工作台交付 / 二次交付** —— `services/salesDeliveryService.js` 把明细改成「已交付」的同一个
   `gateway.update` 里带 `deliveredAt: Number(occurredAt || Date.now())`
   （`occurredAt` 与库存流水同值）；二次交付走同一个 `deliver()`，自动覆盖；
3. **换货新行** —— `services/afterSalesExchangeService.js` 创建新明细时带
   `deliveredAt: this.now()`（与 `soldAt` 同刻）。

## 规则边界

- 这是继「收付日」之后**第二个允许代码写的时间字段**（判据相同：动作发生那一刻只有程序知道）；
  已写进 `AGENTS.md`「时间字段」一节。
- **不写**：未交付（等交付）、已退货（保留原交付日）、已换货（新行写、原行保留）、已赔货（暂无写路径）。
- **重复交付**走 `duplicate` 分支，**不覆盖**原交付日。
- **代码不回填历史行**：历史值由业务负责人本人回填。

## 与统计口径的关系

本次**只把字段写起来**；销售分析的「销售数量」目前仍按**销售日**归属，
要不要改成按**交付日**是下一步单独的口径决定（见 `docs/owner-requests-backlog.md`）。

## 判据

- `test/salesDeliveredAt.test.js`：
  现货建单带交付日 / 预定单不带；交付写入 `occurredAt`；重复交付不覆盖；换货新行带交付日。
- schema 闸门：`交付日` 在 `salesDetail.fields` 里（`v1:schema-check:sales`）。
