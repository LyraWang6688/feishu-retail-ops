# 退货扫码草稿自动保存（2026-12-05）

> 复用采购草稿的通用 autoSave 核心；**不新建存储**，落现有扫码会话 scan_sessions。
> 无开关，始终开启；手动保存按钮不需要（扫码页原本没有）。

## 一、范围

只保存退货页**当前这一件**的：
- 货品 record ID；
- 尺码 + 退货数量；
- 整单金额（分）。

“＋再加一个货品”的多货品暂存仍走既有 `return:pending`；本次不重复存。

## 二、行为

- 数量/金额变化：本地不新增存储，直接 debounce 1 秒后 POST；
- 连续操作最多 5 秒必存一次；单飞；hash 不变跳过；
- 页面隐藏/离开 keepalive 补一次；
- 页面刷新：服务端渲染时把会话里的 `return_draft` 写进表单 data-json；前端模块回填并触发预览；
- 点“＋再加一个货品”成功：清掉当前页草稿，避免 303 回来又回填；
- 提交退货：客户端先等当前保存收尾，再提交；服务端排后台后清掉当前页草稿；
- 空数量/空金额：保存接口清空草稿；
- 非 v1 旧快照：忽略，不回填。

## 三、接口

`POST /r/:recordId/return-draft`

Body：

```json
{
  "version": 1,
  "product_record_id": "rec...",
  "entries": [{ "size": 39, "quantity": 2 }],
  "amount_cents": 10000
}
```

- 失败/非法数量/金额 ⇒ 400，不写会话；
- 空条目 ⇒ 清空，返回 `cleared: true`；
- 成功 ⇒ `{ success: true, savedAt }`。

## 四、落点与日志

- 会话字段：`scan_sessions.return_draft`；
- TTL 沿用扫码会话（默认 12 小时）；
- 不写采购主表 / 采购明细 / 库存 / P交易；
- 日志：
  - `scan.return_draft.saved`（product / entries / amount / duration）；
  - `scan.return_draft.cleared`；
  - `scan.return_draft.save_failed`。

## 五、文件

| 层 | 文件 |
| --- | --- |
| 会话读写 | `src/routes/scanPage/sessionFlow.js` 的 `createReturnDraft` |
| 路由 | `src/routes/scanPage/returnDraft.js` |
| 页面读取 | `src/routes/scanPage/pages.js` |
| 表单渲染 | `src/views/scanPage/returnBlock.js` |
| 脚本注入 | `src/views/scanPage/script.js` / `layout.js` |
| 前端适配 | `public/workbench/features/scanReturn/returnDraft.js` |
| 配置 | `src/config/scanPage.js` 的 `RETURN_FORM` |
| 清理 | `actionRoutes.js`（加货）/ `handlers/purchase.js`（提交） |
| 测试 | `test/returnDraftService.test.js`、`returnDraftRoute.test.js`、`returnPreviewRender.test.js`、`test/e2e/return-draft.spec.js` |
