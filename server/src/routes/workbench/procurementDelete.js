'use strict';

const { PROCUREMENT_PAGE } = require('../../config/procurementPage');
const { V1_BITABLE_SCHEMA } = require('../../config/v1BitableSchema');
const { V1BitableGateway } = require('../../services/v1BitableGateway');
const { createProcurementDeleteService } = require('../../services/procurementDeleteService');

/**
 * 采购「整批删除」路由（2026-12-03 业务负责人）。
 *
 * 为什么是**同步**（与「修改」的 202 / 后台那一跑不同）：
 *   · 删除只有 2 次飞书调用（一次批量删明细 + 一次删主表），1~2 秒就完；
 *   · 删除是**破坏性动作**，她必须当场看到「删掉了 / 为什么不能删」——
 *     若做成后台，失败只会进运营群，她会以为已经删了（刷新才发现还在）。
 *   ⇒ 这里同步跑、如实回：ok:false ⇒ 400 + 人话；成功 ⇒ 200 + 已删除的明细数。
 *
 * 🔴 守卫与落表全在 services/procurementDeleteService.js（本文件只做鉴权上下文 / 状态码 / 日志）。
 */
/**
 * 删除服务的装配（放在本文件里，`routes/workbench/purchase.js` 只管"注册一条路由"）。
 * 依赖：gateway / 既有 PurchaseWebhookService（orderBatches / references / batchLocator）/ 串行队列。
 */
const createProcurementDeleteResolver = ({ options = {}, queue, webhooksOf } = {}) => {
  let instance = options.procurementDelete || null;
  return () => {
    if (!instance) {
      const gateway = options.gateway || new V1BitableGateway();
      const webhooks = webhooksOf(gateway);
      instance = createProcurementDeleteService({
        gateway,
        schema: options.schema || V1_BITABLE_SCHEMA,
        config: PROCUREMENT_PAGE,
        orderBatches: webhooks.orderBatches,
        references: webhooks.references,
        batchLocator: webhooks.batchLocator,
        queue,
      });
    }
    return instance;
  };
};

const registerProcurementDeleteRoute = ({
  router, resolveDelete, logError, config = PROCUREMENT_PAGE,
} = {}) => {
  const settings = config.batchDelete || {};
  const texts = settings.texts || {};
  if (settings.enabled === false) {
    // 关掉时连端点都不挂：页面上也不画那个按钮（双保险）。
    return;
  }
  router.post(config.endpoints.remove, async (req, res) => {
    const batchNo = String(req.body?.batchNo || '').trim();
    try {
      const result = await resolveDelete().remove({
        openId: req.workbenchUser?.open_id,
        batchNo,
        requestId: req.requestId,
      });
      if (!result.ok) {
        // 400 = 她填错 / 数据不满足业务（一个字都没删）；与 modify/accept 的失败口径一致。
        return res.status(400).json({ success: false, code: result.code, error: result.message });
      }
      return res.json({
        success: true,
        batch_no: result.batchNo,
        detail_count: result.detailCount,
        already_deleted: result.alreadyDeleted === true,
        message: result.message,
      });
    } catch (error) {
      logError('workbench.procurement.delete.failed', {
        request_id: req.requestId, batch_no: batchNo, error: error?.message,
      });
      // 502 = 系统那边没处理成（写库失败）；原因不回显内部字段名。
      return res.status(502).json({ success: false, error: texts.failed });
    }
  });
};

module.exports = { registerProcurementDeleteRoute, createProcurementDeleteResolver };
