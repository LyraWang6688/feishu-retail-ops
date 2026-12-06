# 配品采购：报货与验收（2026-12-06）

## 结论

配品采购和鞋类共用同一条采购主链路：

```text
供应主表             = 采购单头
鞋类采购明细         = 鞋类采购单行
配品采购明细         = 配品采购单行
```

差异由 `config/purchaseKinds.js` 控制。配品不写库存、不写采购明细（鞋类明细）。

## 报货

- 一张配品采购单 = 供应主表 1 行 + 配品采购明细 N 行
- 供应商从「供应商管理.配品供应商 = true」中选
- 配品名称必填，数量必填且为正整数，规格说明选填
- 报货不写货单金额、不写验收情况
- 供应主表头不写报货数量（单位不同，不汇总）
- 生成「配品采购单」PNG，不带金额
- 发采购群、回填供应主表「我方单据」

接口：

```text
GET  /api/workbench/purchase/accessory/options
POST /api/workbench/purchase/accessory/reports
```

## 验收

- 逐行验收，一条配品行一个验收状态
- 最后一行验收完成时：
  - 写供应主表：货单金额 / 验收人 / 到货日
  - 写 P交易明细一条：交易明细ID + 报货批次号，不写供应商
  - 生成「配品验收单」PNG（带金额）
  - 发群 / 回填我方单据
- 全程不写库存、库存流水、实时库存、配品库存数量

接口：

```text
GET  /api/workbench/purchase/accessory/pending
POST /api/workbench/purchase/accessory/accept
```

## 页面

- `/workbench/accessory-purchase.html`
- `/workbench/accessory-purchase-acceptance.html`

工作台采购 tab 的「配品」卡片已改成报货 / 验收两个入口。

## 部署前

服务器环境变量需要补：

```text
FEISHU_V1_ACCESSORY_PURCHASE_DETAIL_TABLE_ID=tblsUDeeasYLIMxI
```

生产部署必须取得用户当次明确授权。

## 测试

- 全量单测：2959 条，2958 通过，1 跳过，0 失败
- 配品页面 e2e：2 条通过
- 工作台入口 e2e：1 条通过
- 配品采购单 PNG 实际渲染验证
