'use strict';

/**
 * 采购「按供应商出图分组身份」—— 2026-10-18 从 `services/purchaseWebhookService.js`
 * **原样搬出**（文件大小门禁，见 task-6）。分桶口径仍在 `services/supplierSplitService.js`
 * （唯一一处）。
 *
 * 2026-12-04：不再读取 `supplier_groups` 字段（新计划也不再冻结），
 * 分组只按 `task.draft.items` 现算；批次号/组键/单据键由纯函数 `splitBySupplier` 给。
 */
const { textValue } = require('../v1BitableGateway');
const { splitBySupplier, groupItemsBySupplier: groupItemsBySupplierOf } = require('../supplierSplitService');

const supplierGroups = {
  // 同一个供应商的明细合成一张图。没有供应商的明细（历史草稿）归到一组，
  // 宁可出一张"未标注供应商"的图，也不能拆成一人一张。
  //
  // ⭐⭐ 2026-10-16（供应商拆分 · 她选的 ⓐ）：**分桶口径搬进 `services/supplierSplitService.js`**
  //   —— 出图 / 分组键 / 判据现在是**同一个纯函数**（`groupItemsBySupplierOf`）✓。
  //   行为**一个字没变**（同一趟遍历、同样"第一次出现的顺序"、同样把空供应商归一组 ✓）；
  //   这里保留方法名，是因为它已经是被调用方与用例认识的口子（换名只会制造无谓的 diff ✗）。
  groupItemsBySupplier(items) {
    return groupItemsBySupplierOf(items, this.supplierSplit);
  },

  /**
   * ⭐⭐ 2026-10-16（供应商拆分 · 业务负责人拍板 **ⓐ**）：**这一次要出的报货单 = 按供应商分的几组**。
   *
   * 2026-12-04：不再读 `supplier_groups` 字段（新计划也不再冻结）
   *   ⇒ 只按 items 现算（同一个纯函数 ✓ 不会漂）。
   *
   * 🔴 **批次号仍然是同一个** ⇒ 这里**只分组、不换号**：
   *   所有组共用 `posting.batch_no`，出图那一步把每组的图都挂到**同一行**的「单据」上 ✓。
   *
   * @returns {Array<{key:string, supplierRecordId:string, items:Array, indexes:Array<number>,
   *                  groupKey:string, documentKey:string}>}
   */
  supplierReportGroups(task, posting = {}) {
    const draft = task?.draft || {};
    const items = Array.isArray(draft.items) ? draft.items : [];
    const batchNo = posting.batch_no || draft.batch_no || '';
    const batchKey = String(posting.batch_key || task?.posting_plan?.batch_key || '');
    return this.groupItemsBySupplier(items).map((group) => {
      const computed = splitBySupplier({
        items: group.items,
        batchNo,
        batchKey,
        config: this.supplierSplit,
      }).groups[0] || { group_key: '', document_key: '' };
      return {
        key: group.key,
        supplierRecordId: group.supplierRecordId,
        items: group.items,
        indexes: group.indexes,
        groupKey: String(computed.group_key || ''),
        documentKey: String(computed.document_key || ''),
      };
    });
  },

  async resolveSupplierName(supplierRecordId) {
    if (!supplierRecordId) return '';
    const table = this.gateway.table('supplier');
    const record = await this.gateway.get('supplier', supplierRecordId).catch(() => null);
    return textValue(record?.fields?.[table.fields.name]).trim();
  },
};

module.exports = supplierGroups;
