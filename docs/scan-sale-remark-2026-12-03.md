# 扫码销售「备注」（2026-12-03）

> 业务负责人 2026-12-03：销售主表的「备注」要在**扫码销售第一步（货品页）**出现，**非必填**；
> 放在金额输入下面，**多行文本框**，最长 **200 字**。

## 数据落点

| 项 | 值 |
|---|---|
| 表 | 销售主表（tblLjFe3NjU61xKB） |
| 字段 | 备注（文本） |
| 语义键 | remark（v1BitableSchema.salesEntry.fields） |
| 写入 | 建单/收口时写；**空备注不写这一列** |

## 链路

1. **货品页**（views/scanPage/paymentBlock.js 的 saleFormHtml）：金额下面一个 textarea name=remark maxlength=200 rows=2，标签「备注（可不填）」，**没有 required**；
2. **货品页提交**（submitDraft.prepareSubmitDraft）：remark 写进会话 sale.remark（trim + 200 字截断）；
3. **资金页提交**（handlers/payment.js）：从会话读 sale.remark，传 submitSale({ orderRemark })；
4. **同步/异步两条写库路**都带 remark：
   - 同步：SalesOrderService.confirm 的主表 update / finalizeOneShot 收口；
   - 异步：salesPayload.buildSalePayload 冻结 remark → salesAsyncWorker 重建 payload → submitSale({orderRemark})；
5. **保存草稿**：SALES_DRAFT.formFields 加 remark，草稿快照/恢复都带上；
6. **卖完下架确认层**：原提交 body 原样回显，备注不会被弹层丢掉。

## 边界

- 只有**正常销售**的货品页显示；售后换货（flow.id=afterSalesExchange）不显示；
- 备注是**整单一条**，不是每双一条；
- 空备注 ⇒ 不写「备注」列（不留空串）。

## 判据

- test/scanSaleRemark.test.js：渲染（非必填/200/回填）、换货页不渲染、会话存储、草稿快照、payload 冻结；
- test/salesMvp.test.js：remark 写进销售主表「备注」。
