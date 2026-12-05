'use strict';

/**
 * 采购「出单计划冻结」（幂等键的唯一来源）＋ 兜底取号 —— 2026-10-18 从
 * `services/purchaseWebhookService.js` **原样搬出**（文件大小门禁，见 task-6）。
 * 计划形状 / 幂等键 / 落盘时机**保留**；2026-12-04 起**不再冻结 supplier_groups**。
 *
 * ⚠️ mixin：`this` = `PurchaseWebhookService` 实例（facade 保留同名薄委托方法）。
 */
const { logWarn } = require('../../utils/logger');

const postingPlan = {
  /**
   * 生成并持久化 Posting Plan。
   *
   * 这个计划有两个作用，缺一不可：
   * 1. 幂等键的唯一来源——重试时必须复用同一批键，每次重新生成等于没有幂等；
   * 2. 崩溃后的恢复清单——知道「应该写几条、写到哪一条」。
   *
   * 所以它必须在任何远端写入之前落盘；落盘失败就不能开始写。
   *
   * ⭐⭐ 2026-10-16（供应商拆分 · 业务负责人拍板 **ⓐ**）：曾在这里冻结
   *   `plan.supplier_groups`（组键 / 单据键随计划落盘，重试逐字复用）。
   * 2026-12-04：一批一供应商（采购页/退货都在提交时拆独立批次）⇒ **不再冻结
   *   supplier_groups**；计划里只留 batch/items，出图时按 items 现算。
   *   `supplier_groups` 字段**不再读取**；计划只认 items，
   *   复用已冻结的计划前同样先过「多供应商 ⇒ 当场拒绝」的闸门。
   */
  async ensurePostingPlan(taskId, task) {
    const draft = task.draft || {};
    // 2026-12-04：一批一供应商。取号 / 写库 / 复用已冻结的计划之前都先校验（零写入）。
    const assertSingleSupplier = (list) => {
      const rows = Array.isArray(list) ? list : [];
      const supplierIds = new Set(rows
        .map((item) => String(item.supplier_record_id || draft.supplier_record_id || '').trim())
        .filter(Boolean));
      if (supplierIds.size > 1) {
        logWarn(this.supplierSplit.events.multiSupplierBatch, {
          task_id: taskId,
          supplier_ids: [...supplierIds],
          item_count: rows.length,
          note: '一个采购批次只能包含一个供应商；请按供应商拆开后再提交',
        });
        throw new Error(this.supplierSplit.texts.multiSupplierBatch);
      }
    };
    if (task.posting_plan?.version === 1) {
      assertSingleSupplier(task.posting_plan.items || []);
      return task.posting_plan;
    }
    const items = draft.items || [];
    if (!items.length) throw new Error('采购申请草稿没有任何明细，无法生成采购计划');
    assertSingleSupplier(items);
    const supplierId = String(items
      .map((item) => String(item.supplier_record_id || draft.supplier_record_id || '').trim())
      .find(Boolean) || '').trim();
    const supplierName = await this.resolveSupplierName(supplierId);
    const plan = {
      version: 1,
      batch_key: `purchase_batch:${taskId}`,
      // 批次号也只生成一次：重试时重新取号会变成一个已存在批次的新号。
      batch_no: draft.batch_no || (await this.nextBatchNo(supplierName)),
      items: items.map((item, index) => ({
        // item_key 是「计划里第几条」的稳定标识，随计划一起持久化，
        // 因此重试时不会因为数组顺序变化而换键。
        item_key: `${taskId}:${index}`,
        request_key: `purchase_request:${taskId}:${index}`,
        // ⛔ `report_record_id`（「信息填写」那条报单记录）**已删除（2026-10-09）**：
        //    报单入口退场 ⇒ 这个字段没有任何读方，留着只会在日志/排查里误导。
        product_record_id: item.product_record_id,
        // ⭐ 2026-11-09：页面来源（new/replenish），只给「销售明细.采购明细」回填区分用，不写表。
        source: String(item.source || '').trim(),
        // ⭐ 2026-10-16（供应商拆分）：**每条明细自己的供应商也要冻结进计划** ——
        //   分组就是按它分的（明细没带才退回批次级那一个；两个都没有 ⇒ 落"没标注"桶 ✓）。
        //   ⚠️ 只管**分组/出图**，**不写表**：「采购明细.供应商」是公式列 /「采购主表.供应商」
        //      是她在表上维护的（代码只读不写 ✗）——分组落在"每组一张报货单"上 ✓。
        supplier_record_id: String(item.supplier_record_id || draft.supplier_record_id || ''),
        // 历史草稿可能带 `size: null`（采购退货那条链路，已退场）：这里保留 null，
        // 写入时**不写「尺码」字段**。不能写 Number(null)=0（0 会被尺码解析判成非法）。
        size: item.size === null || item.size === undefined ? null : Number(item.size),
        quantity: Number(item.quantity),
        // 行为按明细走（明细没带才退回批次级的那一个）。「报货信息.采购行为」是关联
        // 「行为管理」，出图/查询都要用它。
        behavior_record_id: item.behavior_record_id || draft.behavior_record_id || '',
      })),
    };
    const updated = await this.store.update(taskId, { posting_plan: plan, posting_stage: 'posting_plan_created' });
    return updated.posting_plan;
  },

  /**
   * **兜底**的取号（业务负责人 2026-10-07 把格式改成 `CGD-YYYYMMDD-NNNN`）。
   *
   * ⚠️ 正常路径**不走这里**：号在**入口**就按包生成并写回「信息填写」了
   *（见 ensureReportBatchNo）—— 所以归批、出图、写「报货批次」用的都是同一个号。
   * 这个方法只在"入口没写成"时兜底（入口读不到那条记录、没权限等），
   * 由 `ensurePostingPlan` 调用，**只生成、不写回**。
   *
   * ⚠️ 生成的号会落进「报货批次」的「报货批次号」，而生成器的计数**同时数**两张表
   *   （见 `PurchaseBatchNoGenerator` 文件头 ②），所以兜底路径占掉的号也不会被别人重发。
   * ⚠️ 走串行队列 + 生成器内部的"本进程已发集合"：即便是兜底，也不会连发两个同号。
   */
  async nextBatchNo(supplierName = '') {
    const table = this.gateway.table('purchaseOrderBatch');
    if (!table.tableId) throw new Error('未配置「采购主表」的表 ID：FEISHU_V1_PURCHASE_ORDER_BATCH_TABLE_ID');
    return this.batchNoGenerator.runExclusive(async () => {
      const generated = await this.batchNoGenerator.next({ source: 'fallback', supplierName });
      return generated.batchNo;
    });
  },
};

module.exports = postingPlan;
