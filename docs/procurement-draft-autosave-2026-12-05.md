# 采购草稿自动保存（2026-12-05）

> 业务负责人确认：自动保存**不做开关，始终开启**；手动「保存草稿」保留。
> 本文记录 PR1（采购）的口径与验收；退货（PR2）复用同一套 autoSave 核心，落点仍走扫码会话。

## 一、行为

- 改数量 / 自定义尺码 / 手动加货 / 修改单上下文：
  - 本地 localStorage 立即存；
  - 服务端**停止操作 1 秒后**保存；
  - 连续操作最多**5 秒**必存一次；
  - 同一时间只允许一个保存请求在飞；在飞期间的改动合并成“再存一次”；
  - 内容 hash 与上次成功保存相同 ⇒ 跳过；
  - 页面隐藏 / 离开用 keepalive 补一次。
- 底部状态：保存中 / 已保存 HH:mm / 有未保存修改 / 保存失败，不反复弹 toast。
- 手动「保存草稿」：立即 flush，仍弹一次“草稿已保存”。
- 提交 / 提交修改：先取消定时器、等当前请求收尾，再走原提交链路；成功后删除服务端草稿。
- 清空：先停自动保存、等请求收尾，再删服务端草稿 + 清本地。
- 合计为 0：自动保存会删服务端草稿，避免旧草稿下次被恢复。

## 二、恢复优先级

1. 本机有未保存修改（dirty=true）⇒ 本机；
2. 服务端快照 version 不是当前 3 ⇒ 删除，不恢复；
3. 服务端 savedAt 比本机新 ⇒ 服务端；
4. 其余有本机用本机，没有本机用服务端。

## 三、服务端

- 仍是一人一份、30 天 TTL、只存 JSON；不写采购表、不建批次、不扣库存。
- 删除 PROCUREMENT_DRAFT_ENABLED，草稿服务始终可用。
- 保存校验 snapshot.version === 3；旧 v1/v2 快照返回 draft_version_mismatch，不落盘。
- 新增日志：
  - workbench.procurement_draft.saved：source / snapshot_version / products / bytes / duration_ms；
  - workbench.procurement_draft.loaded：has_draft / snapshot_version / products；
  - workbench.procurement_draft.version_rejected。
- 保存响应带 savedAt、version。

## 四、文件

| 层 | 文件 |
| --- | --- |
| 通用核心 | server/public/workbench/core/autoSave.js |
| 采购适配 | server/public/workbench/features/procurement/draftController.js |
| 采购动作 | server/public/workbench/features/procurement/draftActions.js |
| 页面接线 | features/procurement/index.js、render.js、api.js、config/procurement.js、procurement.css |
| 服务端 | src/config/procurementDraft.js、src/services/procurementDraftService.js、src/routes/workbench/procurementDraft.js |
| 测试 | test/procurementDraftAutoSave.test.js、procurementDraftService.test.js、procurementDraftRoute.test.js、test/e2e/procurement.spec.js |

## 五、验收

- 连续输入 10 次，停止 1 秒后只 POST 1 次；
- 连续操作超过 5 秒，最多每 5 秒 1 次；
- 请求在飞时继续改，不并发；结束后只补存最后一份；
- 相同内容不再 POST；
- 保存失败：状态提示 + 本地保留 + 指数退避；
- 刷新：本机 dirty 优先；否则服务端更新优先；v2 删除不恢复；
- 提交成功后 DELETE 服务端草稿，晚到的保存不能复活；
- 清空后服务端无草稿。
