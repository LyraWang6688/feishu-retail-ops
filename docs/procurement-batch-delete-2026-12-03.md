# 采购预览区「整批删除」· 2026-12-03

> 业务负责人：**在现在展示的已报货批次上，再增加一个整批删除**；
> 展示逻辑不变；只影响「供应主表」和「采购明细」两张表。

## 1. 口径

- **入口**：采购页 → 预览区 → 已报货批次卡（「展开 / 修改」旁边）的「删除」；
- **可删**：本人报的、**发生行为 = 报货**（验收后会变成入库、退货是退货 ⇒ 自动不可删）的批次；
- **只删两张表**：先删「采购明细」，再删「供应主表」那一行；
- P交易明细 / 库存流水 / 实时库存 **不受影响**（报货阶段它们本来就没有行）；
- 重复删同一批 ⇒ 主表已不在 ⇒ 当「已删除」成功返回（幂等）。

## 2. 为什么同步（与「修改」的异步不同）

删除只有 **2 次飞书调用**（一次批量删明细 + 一次删主表），1~2 秒就完；
而删除是破坏性动作，她必须**当场**看到「删掉了 / 为什么不能删」。
做成后台的话，失败只会进运营群，她会以为已经删了（刷新才发现还在）。

## 3. 配置（config/procurementPage.js 的 batchDelete 段）

| 键 | 默认 | 作用 |
| --- | --- | --- |
| enabled | true | 关掉时端点不挂、页面不画按钮 |
| guards.requireReporter | true | 只能删自己报的 |
| guards.requireOrderBehavior | true | 只删「发生行为 = 报货」 |
| guards.requireNoInbound | true | 「已入库数量」合计 > 0 ⇒ 拒 |
| guards.maxDetails | 500 | 与 deleteBatch 单次分片一致 |
| snapshot.enabled / dir | true / data/procurement_delete_audit | 删前整批快照（人工可恢复） |
| markLocalMappingDeleted | true | 本地「群消息 ↔ 批次」映射标记 deleted |
| texts.* | — | 按钮 / 确认（含批次号+双数）/ 成功 / 各类拒绝人话 |
| events.* | — | requested / deleted / rejected / failed |

## 4. 与数据表的协同

| 表 | 删除时 | 处理 |
| --- | --- | --- |
| 供应主表 | 整行删除 | 9 点推送 / 验收列表 / 已报货列表都以它为准 ⇒ 自动消失 |
| 采购明细 | 整批删除 | 优先走「供应主表.采购明细」双向关联；老批次没有关联时**严格按批次号关联**过滤（不多删） |
| 库存流水 / 实时库存 / P交易明细 | 不动 | 报货阶段无行；只读兜底「已入库数量 > 0」⇒ 拒删 |
| 我方 / 对方单据（附件） | 随主表行消失 | 素材库 / 云盘文件**不删**（避免误删共享盘） |
| 本地群话题映射 | 残留 | 标记 status: deleted（不物理删，留排查线索） |
| 写审计 | gateway.delete 不进 write audit | 用 procurement.delete.* 日志 + 删前快照当审计 |

## 5. 判据

- test/procurementDeleteService.test.js：AC-PD0（只碰两张表，不引库存/交易/销售）· AC-PD1（顺序：明细→主表；快照；映射）· AC-PD2（非本人拒）· AC-PD3（已验收拒）· AC-PD4（重复删幂等）· AC-PD5（已入库拒）· AC-PD6（明细部分失败 ⇒ 主表不动）· AC-PD7（无关联老批次按批次号严格过滤）；
- test/procurementDeleteRoute.test.js：成功 200 / 拒绝 400 + code / 写库失败 502 + 配置人话 / 关闭时 404；
- test/procurementBatchDeleteUi.test.js：按钮只在已报货卡、先确认再请求、确认文案带批次号+双数、失败恢复、config/tokens。

## 6. 回滚

删除功能是**新增**：把 batchDelete.enabled 配成 false ⇒ 端点不挂、按钮不画（不动代码即可下线）。

## 7. 2026-12-03 真机后提速（业务负责人批准）

真机第一次用：单次删除 **15~19 秒**，她在同一批上**连点了 3 次**。
后两次是安全的（队列串行 + 幂等回 200），但体验不对，于是补了三刀：

1. **前端**：删除进行中**禁用全部删除按钮 + 盖遮罩**（`pr-delete-mask`），控制器再用 `busy` 兜底；
2. **后端**：`PurchaseOrderBatchService.findByBatchNo` 从**整表读**改成按「报货批次号」**过滤查询**
   （文本列可 filter；过滤出错才回退整表读，过滤为空直接 null）；
3. **文案**：重复删/已删过 ⇒ 「这一批已经删过了（可能刚被同一个人删掉）」。

判据：`test/purchaseOrderBatchLookup.test.js`（AC-PBF1..3）＋ `procurementBatchDeleteUi` 的遮罩/全禁用断言。
