'use strict';

/**
 * 扫码路由「写上下文 / 多货品提交」helpers（深拆 P3c：从 `routes/scanPage/index.js` 搬出，**只搬不改**）。
 *
 * 🔴 2026-11-09（业务负责人：「隐藏的旧「标签」领域块，可以删除」）：
 *   「打印这一款」那一整块（渲染 + 动作 + 打印上下文）**物理删除** —— 本文件不再有 `buildPrintContext`。
 */

// 🔴 2026-12-07：统一 toast 的那处调用（多货品退货提交）随扫码退货退场 ⇒ 本文件不再需要它。
const { postContextQuery } = require('../../services/scanFlowService');

const createFlowHelpers = ({
  DEFAULT_REALM, arrival, backTargetFor, buildPaymentRows, candidatePaymentMethods, config, fillWriteText, gateway, logError, logInfo, logWarn, markRealmUsed, openIdOf, postActionFor, realmOfAction, respondWriteFailure, router, writeConfig, writeService,
}) => {
    // 🔴 2026-12-07：扫码采购退货的「多货品提交」（`submitMultiItemOrder`，含按供应商拆批 /
    //   卖完下架 / 后台那一跑）随整条扫码退货链退场删除 —— 它唯一的调用方是已删除的
    //   `handlers/purchase.js`。工作台退货用它自己的提交（`workbenchReturnWorkspaceService.submit`）。

    const buildWriteContext = async (req, view, realm = DEFAULT_REALM, extra = {}) => {
      if (!writeService) return null;
      const openId = openIdOf(req);
      if (!openId) return null;
      const texts = writeConfig.texts;
      const fields = writeConfig.fields;
      // ⭐ 本单是**按人（登录会话）**存的（`scanSessionService.idOf(openId)`），
      //    **不是按编号** ⇒ 扫 A 加一双、再扫 B 加一双，读到的**是同一份本单**
      //    （"一单跨款累积"就是这么成立的；见 `services/scanSessionService.js` 的文件头）。
      const session = await writeService.sessions.get(openId).catch((error) => {
        // 读自己的会话失败**不影响看库存**：把表单退化成"还没加任何一双"，
        // 她照样能加单（加的时候会重建）。只记一条 warn，不给她报错。
        logWarn(writeConfig.events.failed, {
          request_id: req.requestId, reason: 'session_read_failed', error: error.message,
        });
        return null;
      });
      const sizes = (view.rows || [])
        .filter((row) => !row.unknown_size)
        .map((row) => ({ size_text: row.size_text, missing: Boolean(row.missing) }));
      const defaultPaymentMethod = writeConfig.sale.defaultPaymentMethod;
      // ⭐ 2026-10-26（按页拆分读取）：货品页/库存页/补货页/退货页**都不需要收款方式**；
      //   以前这里无条件读「收款方式管理」（冷缓存时一次飞书读，实测让扫码页 post_lookup ≈5.4s）。
      //   ⇒ 这里不再读；资金页由 `step2WriteOf` 的调用方显式传入候选（那才是它唯一的使用者）。
      const paymentMethods = [];
      // 2026-11-27：销售草稿只属于「销售建单」这个 realm+flow —— 库存/退货/售后换款式不读它。
      const flowId = String(req.query?.flow || 'sales');
      const showSaleDraft = realm === 'sales' && flowId === 'sales';
      const lines = showSaleDraft ? (session?.sale?.lines || []) : [];
      // 2026-12-14：组模式下补样品候选按整组算（配置驱动；没有组参数 ⇒ null，走原逻辑）。
      const groupParam = String(require('../../config/samplePromotion').SAMPLE_PROMOTION.candidates?.groupParam || 'group');
      const groupId = String(req.query?.[groupParam] || '').trim();
      let sampleCandidates = null;
      if (realm === 'sales' && groupId && gateway) {
        try {
          const { createProductGroupStockService } = require('../../services/productGroupStockService');
          const { groupSampleCandidates } = require('../../services/samplePromotionCandidates');
          sampleCandidates = await groupSampleCandidates({
            groupService: createProductGroupStockService({ gateway }),
            groupId,
            currentProductId: view.product_record_id,
          });
        } catch (error) {
          logWarn(writeConfig.events.failed, { request_id: req.requestId, reason: 'sample_candidates_failed', error: String(error?.message || error).slice(0, 200) });
        }
      }
      return {
        sampleCandidates,
        enabled: true,
        saleEnabled: writeConfig.sale.enabled !== false,
        texts,
        fields,
        actions: writeConfig.actions,
        // ⭐⭐ `/r/{recordId}` 底下表单必须 POST 回 `/r/{recordId}`（否则提交会落到"按编号"那条路）。
        postAction: (() => {
          const base = postActionFor(backTargetFor(req, view.number), realm);
          const flowQuery = postContextQuery(req.query);
          const q = flowQuery ? `${base.includes('?') ? '&' : '?'}${flowQuery}` : '';
          return groupId ? `${base}${q}${(q || base.includes('?')) ? '&' : '?'}${groupParam}=${encodeURIComponent(groupId)}` : `${base}${q}`;
        })(),
        sizes,
        draft: { lines },
        // ⭐ 2026-11-26：货品页确认过的下架 id（资金页原样带到下一次提交）。
        delistProductIds: Array.isArray(extra.delistProductIds) ? extra.delistProductIds : [],
        // ⭐ 2026-11-26：卖完下架确认层的数据（候选 + 原提交 body）—— 由提交路由在命中时传入，
        //   渲染层有它就画确认层、没有就一个字都不多。
        delistConfirm: extra.delistConfirm || null,
        draftForm: showSaleDraft ? (session?.sale?.draft_form || null) : null,
        // ⭐ 2026-12-03：货品页整单备注（非必填）；重渲染/刷草稿时回填。
        remarkValue: showSaleDraft ? String(extra.remark ?? session?.sale?.remark
          ?? session?.sale?.draft_form?.remark ?? '').slice(0, Number(writeConfig.sale?.remarkMaxLength) || 200) : '',
        remarkMaxLength: Number(writeConfig.sale?.remarkMaxLength) || 200,
        saleKey: writeService.sessions.submitKeyFor(openId, session, 'sale'),
        paymentMethods,
        defaultPaymentMethod,
        // ⭐⭐ 总单层的**「付款情况」**（整单三档）：默认档来自配置（**全付**）；
        //     校验失败原地重渲染时，用**她刚才选的那一档**（`extra.paymentStatus`）。
        paymentStatus: String(extra.paymentStatus || writeConfig.sale.paymentStatus?.default || ''),
        defaultPaymentStatus: writeConfig.sale.paymentStatus?.default || '',
        // ⭐ 「部分付」时资金区填的**实付多少**（另外两档服务端不看它）；同样原样回填。
        paidAmount: extra.paidAmount === undefined || extra.paidAmount === null
          ? '' : String(extra.paidAmount),
        // ⭐⭐ 总单层的多笔收款行：预置 N 行（第一行默认「微信」）；校验失败重渲染时
        //     用**她刚填的那几行**（值原样带回来，她改一改就能再提交）。
        paymentRows: buildPaymentRows({
          count: writeConfig.sale.paymentRowCount,
          defaultMethod: defaultPaymentMethod,
          rows: extra.paymentRows,
        }),
        // 校验失败时挂在表单上方的那句人话（差额）；成功路径上是空串。
        errorText: String(extra.errorText || ''),
        // 「刚加入本单」那一句（**文案来自配置**，只有数字来自会话 ⇒ 没有回显注入面）。
        notice: String(req.query?.added || '') === '1' && lines.length
          ? fillWriteText(texts.lineAddedBanner, { count: lines.length })
          : '',
      };
    };

    const loadPendingBatches = async (requestId, timing = null) => {
      if (!arrival()) return null;
      return arrival().pendingBatches({ timing }).catch((error) => {
        logWarn(writeConfig.events.failed, {
          request_id: requestId, reason: 'accept_pending_batches_failed', error: error.message,
        });
        return { ok: false, batches: [] };
      });
    };

  // 2026-11-26（业务负责人选 B）：「扫完自动清上一单草稿」整块退场 ——
  //   clearDraftForScanIfNeeded 与它的 keepDraft 配置一起删除（所有入口本来就是"保留"，
  //   今天行为零变化；以后要恢复需重新实现）。

  return { buildWriteContext, loadPendingBatches };
};

module.exports = { createFlowHelpers };