# 多表关联字段捷径（Feishu Base Field Shortcut · FaaS）

![多表关联字段图标](assets/multi-table-link-icon-512.png)

仿照飞书原生「单向/双向关联」的配置体验，但**目标数据表可以选择多张**：

- 配置可选 1–20 张目标数据表（TableSelect 多选）
- 「可关联的记录范围」可选 **所有记录** / **指定记录**（record_id 列表）
- 「选择方式」可选 **单选** / **多选**（多选上限 500，与原生关联一致）
- 可选「当前记录匹配字段」+「目标表匹配字段名」做字段匹配（如 报货批次.recordID = 库存流水.关联采购）
- 返回 Object 字段：关联结果摘要、条数、引用明细（隐藏）

## 注意

这是**只读的计算字段**，不是可双击勾选的原生「关联记录」；要看原始记录用输出里的工作台/引用明细。
目标表并不是飞书原生链接（原生关联字段目标表锁定）。

## 目录 / 开发

```bash
cd field-shortcuts/multi-table-link
npm install
npm test        # 先 build 再跑 test/field-shortcut.test.cjs
npm run build   # 官方 lark-base-open-cli build:field → dist/field/private/build/index.js
npm run pack    # 产出 dist/field/output_*.zip（如遇交互提示选择 n）
```

## 上传

1. 打开飞书开发者后台 → 字段捷径 → 上传 zip（已打包好：release/multi-table-link-field-shortcut.zip）
2. 在多维表格新建字段 → 字段捷径 → 安装上面这个字段捷径
3. 字段配置里按需填写：关联数据表（多选）、当前记录匹配字段、目标表匹配字段名、记录范围（all/specified）、指定记录 ID、选择方式（single/multiple）、展示字段、解析服务访问令牌

## 服务端依赖

字段捷径的 `execute` 调 `POST https://api.bamamei.online/api/field-shortcuts/multi-table-link/resolve`。
该接口在 server 里（`src/routes/fieldShortcutResolver.js`）要求 `Authorization: Bearer <FIELD_SHORTCUT_RESOLVER_TOKEN>`。
上线前需要在 server `.env` 配置 `FIELD_SHORTCUT_RESOLVER_TOKEN`，字段配置的「解析服务访问令牌」填同一个值。

## 接口参数

字段捷径发送：
```json
{
  "targets": [{"id": "tblA", "name": "表A"}],
  "selectionMode": "single|multiple",
  "scopeMode": "all|specified",
  "recordIds": "recA, recB",
  "matchTarget": "关联采购",
  "sourceValue": "当前行选中的匹配字段的值",
  "displayField": "摘要"
}
```
服务端返回 `{success,count,total,truncated,results:[{tableId,tableName,recordId,display}]}`。

## 语义

- `scopeMode=all`：不过滤 record_id
- `scopeMode=specified`：只保留 `recordIds` 中的记录（跨所选表）
- `matchTarget` + `sourceValue` 都存在时：只保留目标字段包含该值（record_id / 文本）的记录
- `sourceValue` 为空时：匹配不到任何记录（不会退化成所有记录）
- `selectionMode=single`：只取第一条；`multiple`：最多 500 条；`truncated` 表示是否还有更多

