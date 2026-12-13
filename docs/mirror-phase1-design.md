# 本地镜像（Phase 1）设计：读本地、写飞书

> 起因：2026-12-13 飞书接口月配额用尽（租户合计 1,000,011 / 1,000,000，错误码 99991403），
> 扫码销售、页面查询全部失败。业务负责人确认方向：**后续读走本地镜像**。

## 1. 目标 / 非目标

**目标**

- 读操作不再调用飞书 API（配额消耗从「每天数万」降到「每天几百~一千」）
- 页面/扫码读明显变快（本地 SQLite，毫秒级）
- 飞书 Base 仍是**唯一事实源**与人工入口：你在 Base 改、用表单、看视图，能力不变

**非目标（Phase 1 不做）**

- 不迁移事务表（销售主表/明细/S交易明细/采购/库存流水/售后）—— 留给 Phase 2
- 不改任何业务逻辑、不改页面、不改写库路径
- 不做双向同步（写永远只写飞书，镜像只读）

## 2. 架构

```
飞书多维表格（唯一事实源）
   │ ① 事件订阅 bitable.record.changed（官方口径：事件订阅不计入调用量）
   │ ② 每日一次全量校对（凌晨低峰）
   ▼
本地镜像 data/mirror/mirror.db（node:sqlite，Node 24 内置，无需新依赖）
   ▲            │
   │ 写成功后回写 │ 读（0 飞书调用）
   │            ▼
gateway ────► 扫码页 / 工作台 / 页面查询
   │
   └─ 写：仍走 feishuWriteScheduler → 飞书
```

## 3. 存储

```sql
CREATE TABLE IF NOT EXISTS records (
  table_key   TEXT NOT NULL,      -- 语义键：product / color / liveInventory …
  record_id   TEXT NOT NULL,
  fields_json TEXT NOT NULL,      -- 飞书返回的原始 fields（含 [{record_ids:[...]}] 关联形状）
  updated_at  INTEGER NOT NULL,   -- 本地写入时间（ms）
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (table_key, record_id)
);
CREATE INDEX IF NOT EXISTS idx_records_table ON records(table_key, deleted);

CREATE TABLE IF NOT EXISTS meta (
  table_key      TEXT PRIMARY KEY,
  last_full_sync INTEGER,         -- 上次全量校对完成时间
  last_event_at  INTEGER,         -- 最后一条事件时间
  record_count   INTEGER
);
```

- 位置：`server/data/mirror/mirror.db`（已在 data/ 下，不进 git）
- **存原始 fields**，不做二次映射 ⇒ gateway 返回形状与飞书完全一致，业务代码无感

## 4. 同步（三道）

### ① 事件订阅（实时）

- 入口复用 `src/routes/larkEvents.js`（已在收 `bitable.record.changed`）
- 收到事件：`{table_id, record_id, action}`
  - `record_created` / `record_updated` → 按 id 读一条（1 次调用）→ upsert
  - `record_deleted` → 标记 deleted=1（0 次调用）
- 只处理镜像白名单里的表；其他表事件维持现状
- 幂等：按 `(table_key, record_id)` upsert；事件重复不会写错

### ② 写后回写（实时）

- gateway 的 create/update 返回值里带 record_id；用**我们写入的 fields** 直接 upsert
- 不在写后额外读（省调用）
- 写失败 → 镜像不动（下次事件/校对纠正）

### ③ 每日全量校对（兜底）

- 每天 03:30（上海时间）对白名单表逐页 listAll，与镜像比对：
  - 飞书有、镜像无 → 补
  - 两边 fields 不一致 → 以飞书为准覆盖
  - 镜像有、飞书无 → 标记 deleted
- 估算：7 张表 × 平均 3~5 页 ≈ 30~50 次调用/天

## 5. 读切换（只改 gateway）

| 方法 | 镜像命中 | 未命中/镜像关闭 |
|---|---|---|
| `listAll(key)` | 本地 SQL 全量 | 原样走飞书 |
| `getBatch(key, ids)` | 本地按 id 查 | 原样走飞书 |
| `get(key, id)` | 本地查单条 | 原样走飞书 |
| `listByFilter(key, 公式)` | 本地取候选 + 公式解释器筛选 | 公式不认识 ⇒ 回退飞书 |
| `create/update/delete` | 不经过镜像 | 原样走飞书，成功后回写 |

**公式解释器范围（Phase 1 只支持我们自己生成的形状）**

- `AND(CurrentValue.[字段] >= "YYYY-MM-DD" , …)` 日期区间
- `OR(...)` 组合
- 其他形状 ⇒ 记一条 warn，回退飞书直读（不会算错，只是费配额）

## 6. 开关与回退

```
MIRROR_ENABLED=false          # 总开关，关掉 = 与现在逐字一致
MIRROR_TABLES=product,color,sizeManagement,liveInventory,supplier,paymentMethod,behavior
MIRROR_FULL_SYNC_HOUR=3       # 每日校对小时（上海时间）
```

- 任何异常（DB 打不开 / 表不在白名单 / 公式不认识）⇒ **自动回退飞书直读**
- 回退不抛错给用户，只记 `mirror.fallback` 日志（带原因）

## 7. 监控

- 事件：`mirror.sync.applied` / `mirror.sync.failed` / `mirror.full_sync.completed` / `mirror.fallback`
- 指标：各表 `record_count`、`last_full_sync`、`last_event_at`、每日回退次数
- 页面不展示；排查时看日志即可

## 8. 判据（能真红）

- AC-MIR-1：`MIRROR_ENABLED=false` 时，gateway 的调用序列与现状**逐字一致**（快照测试）
- AC-MIR-2：写入成功后镜像里能读到同一条记录（不额外调用飞书）
- AC-MIR-3：事件 `record_updated` 到达后，本地读到的是新值；重复事件不重复写
- AC-MIR-4：`listByFilter` 的日期区间与飞书结果**完全一致**（用同一批 mock 数据比对）
- AC-MIR-5：不认识的公式 ⇒ 回退飞书一次，且结果正确
- AC-MIR-6：每日校对能修正「镜像多/少/不一致」三种差异

## 9. Phase 1 表清单（7 张）

| 语义键 | 表 | 读场景 | 变更频率 |
|---|---|---|---|
| product | 货品信息 | 扫码/页面下拉/搜索 | 低 |
| color | 颜色 | 同上 | 极低 |
| sizeManagement | 尺码管理 | 同上 | 极低 |
| liveInventory | 实时库存 | 扫码查库存、快照 | 中（销售/入库时） |
| supplier | 供应商 | 采购/配品 | 低 |
| paymentMethod | 支付方式 | 销售资金页 | 极低 |
| behavior | 行为管理 | 交易类型/库存行为 | 极低 |

> 说明：`liveInventory` 的「库存键」等公式列由飞书算好存进 fields，镜像照存；
> 关联记录变化时该值可能短暂偏旧，靠事件+每日校对收敛（Phase 2 加反查索引）。

## 10. 工作量

| 步骤 | 内容 | 估时 |
|---|---|---|
| 1 | 镜像库 + upsert/查询（node:sqlite） | 0.5 天 |
| 2 | 首次全量建镜像（脚本，限速） | 0.5 天 |
| 3 | 事件订阅接线 + 写后回写 | 0.5 天 |
| 4 | gateway 读切换 + 公式解释器 + 回退 | 0.5 天 |
| 5 | 每日校对 + 监控日志 | 0.5 天 |
| 6 | 单测/快照/回退用例 | 0.5 天 |
| **合计** | | **约 3 天**（比原估 3~5 天略收，因 Node 24 内置 sqlite、事件入口已有） |

## 11. 风险

| 风险 | 对策 |
|---|---|
| 公式/lookup 列在关联变更后短暂偏旧 | 事件重读 + 每日校对；Phase 2 反查索引 |
| 事件漏推 | 每日全量校对 |
| 本地库损坏 | 删除 mirror.db 重启自动重建（首次全量） |
| 磁盘 | 7 张表数据量小（MB 级） |

## 12. Phase 2（后续，不在本单）

事务表（销售主表/明细/S交易明细/采购/库存流水/售后）+ 反查索引 + 公式解释器全覆盖；
目标是**全部读**走镜像，飞书只承担写与人工入口。
