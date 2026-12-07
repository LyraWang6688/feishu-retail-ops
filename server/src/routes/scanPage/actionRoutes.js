'use strict';

const { captureCurrentForm, hasContent } = require('../../services/salesDraftSnapshotService');
const { toCents } = require('../../utils/money');

/** 扫码页路由分组（P4-2c/d 从 routes.js 搬出）。 */
const installScanPageActionRoutes = ({ router, ctx }) => {
  const {
    invalidateInventorySnapshot, buildWriteContext,
    salesAsync, DEFAULT_REALM, SalesFollowupService, addBackPath,
    asList, backTargetFor, candidatePaymentMethods, config, fillWriteText, handleAddLineOf,
    handleClearDraftOf, handlePaymentPayOf, handlePendingExchangeSubmit,
    handleSubmitOrderOf, isDataNotReady, logError,
    logInfo, logWarn, lookupInputOf, markRealmUsed, markTapCode,
    notFoundPage, openIdOf, options, pageSessionKey, parsePaymentRows,
    postActionFor,
    realmOfAction, renderScan,
    resolveRealm, respondFailure, respondSettlementBlock, respondWriteFailure,
    salesRuntime, scanTargetOf, sellableSizeTexts, sendHtml, sendHuman, sendPaymentStep,
    service, uiTapResultMiddleware, unknownActionFailure, voucherPayments, withPageSession, writeConfig,
    writeService, ROUTE_PATTERNS,
  } = ctx;

  // 销售扫码页「保存草稿」：只保存当前会话 + 当前表单，不写销售 / 库存。
  router.post('/:recordId/draft', async (req, res) => {
    const openId = openIdOf(req);
    const body = req.body || {};
    if (!writeService?.sessions || !openId) return res.status(503).json({ success: false, error: 'draft_disabled' });
    const pageToken = req?.scanPageTokenFromCookie === true ? String(req?.scanPageToken || '').trim() : '';
    const sessionId = pageSessionKey(openId, pageToken);
    try {
      const session = await writeService.sessions.get(sessionId);
      const lines = Array.isArray(session?.sale?.lines) ? session.sale.lines : [];
      // 第一双还没加入本单时 lines 为空，但页面上的尺码/金额就是她的操作现场。
      const currentForm = captureCurrentForm({ body, productRecordId: req.params?.recordId });
      if (!hasContent({ lines, currentForm })) return res.status(400).json({ success: false, error: 'draft_empty' });
      const fields = writeConfig.fields;
      const step = String(body.draft_step || body.step || 'goods').trim() === 'payment' ? 'payment' : 'goods';
      let accessoryRows = [];
      try { accessoryRows = JSON.parse(String(body.draft_accessory_rows || '[]')); } catch (error) { accessoryRows = []; }
      const rawLineAmounts = body[fields.lineAmount];
      const lineAmounts = Array.isArray(rawLineAmounts)
        ? rawLineAmounts
        : (rawLineAmounts === undefined ? [] : [rawLineAmounts]);
      // 资金页保存前她可能刚改过每件实收：快照以表单值为准，不只是会话里的旧值。
      const snapshotLines = lines.map((line, index) => (
        lineAmounts[index] === undefined ? line : { ...line, amount: lineAmounts[index] }
      ));
      const first = lines[0] || {};
      const snapshot = {
        product_record_id: currentForm.product_record_id || first.product_record_id || '',
        number: currentForm.number || first.number || '',
        item_no: currentForm.item_no || first.item_no || '',
        color: currentForm.color || first.color || '',
        currentForm,
        lines: JSON.parse(JSON.stringify(snapshotLines)),
        payment: step === 'payment' ? {
          lineAmounts,
          paymentRows: (Array.isArray(body[fields.paymentMethod]) ? body[fields.paymentMethod] : [body[fields.paymentMethod] || ''])
            .map((method, index) => ({
              method: String(method || ''),
              amount: String((Array.isArray(body[fields.paymentAmount]) ? body[fields.paymentAmount] : [body[fields.paymentAmount] || ''])[index] || ''),
            })).filter((row) => row.method || row.amount),
          gift: body[fields.gift] || '',
          accessory: body[fields.accessory] || '',
          accessoryTotal: body[fields.accessoryTotal] || '',
          accessoryRows: Array.isArray(accessoryRows) ? accessoryRows : [],
        } : {},
      };
      const { getSalesDraftService } = require('../../services/salesDraftRuntime');
      const result = await getSalesDraftService().save({
        openId, draftId: String(body.draft_id || '').trim(), step, snapshot,
      });
      if (!result.ok) return res.status(400).json({ success: false, error: result.code || 'draft_save_failed' });
      try {
        await writeService.sessions.store.update(sessionId, (current) => ({
          sale: { ...(current?.sale || {}), draft_id: result.draft.draft_id, draft_form: currentForm },
        }));
      } catch (error) { /* 草稿已存成功；关联当前会话失败不影响这次保存 */ }
      return res.json({ success: true, draftId: result.draft.draft_id, step: result.draft.step, updatedAt: result.draft.updated_at });
    } catch (error) {
      return res.status(502).json({ success: false, error: 'draft_save_failed' });
    }
  });

  router.post(ROUTE_PATTERNS, uiTapResultMiddleware('scan'), async (req, res) => {
    const requestId = req.requestId;
    const body = req.body || {};
    const fields = writeConfig.fields;
    const actions = writeConfig.actions;
    let action = String(body[fields.action] || '');
    // 🔴 2026-12-07：扫码采购退货的「加货 / 删货」两颗按钮随退货页一起删除 ——
    //   本页只剩销售那套动作（`add_line` / `clear_draft` / `submit_order` / 资金页）。
    // ⭐⭐ 2026-10-12（她真机 400 / 1ms，`scan.write.unknown_action` 的 `action_kind=missing`、
    //   但 `body_keys` 里**该带的都带了**：submit_key / size / amount / gift / payment_* ✗）：
    //   ⇒ 那是"**没有提交者的提交**"（webview 里 JS/回车/隐式提交 ⇒ 浏览器**不送**按钮的 name/value ✗）。
    //   窄化兜底：**只有**在"没 action + 带幂等键 + 像销售提交"时，认作 `submitOrder`（并留痕 ✓）。
    //   ⚠️ 不碰标记（零哨兵风险 ✓）；只在这一页（编号页 POST）✓。
    if (!action
      && String(body[fields.submitKey] || '').trim()
      && (body[fields.size] !== undefined || body[fields.amount] !== undefined)) {
      action = actions.submitOrder;
      logWarn('scan.write.action_inferred', {
        request_id: requestId, reason: 'missing_action_default_submit',
        body_keys: Object.keys(body), path: String(req.originalUrl || '').split('?')[0],
      });
    }
    const openId = openIdOf(req);
    // 「回跳到哪一块」= 这一页的领域（认不出来一律回落缺省；两个入口同一条口径）。
    const realm = resolveRealm(req.query?.from);
    // ⭐ 2026-10-18（task-2）请求级包装（**不改 handler 源码**）：注入 sessionKey / context / 领域记忆。
    const pageToken = req?.scanPageTokenFromCookie === true ? String(req?.scanPageToken || '').trim() : '';
    const scopedWriteService = withPageSession(writeService, pageToken);
    const markRealmUsedForPage = (who, realmId) => markRealmUsed(pageSessionKey(who, pageToken), realmId);

    // 🔴 2026-12-07：扫码采购退货的「加货 / 删货」草稿链（`multi_item_add` / `multi_item_remove`）
    //   随退货页整块退场 —— 它只服务 `?from=purchase_return` 那一块（`draftChain` 只有 'return'）。
    //   工作台退货的加/删货走它自己的接口（`workbenchReturnWorkspaceService.addItem/removeItem`）。

    // ⭐ 2026-10-29：非销售 flow（售后换款式）的货品页提交到此为止（不跳资金页、零写入）
    if (handlePendingExchangeSubmit({ req, res, requestId, action, actions, realm, sendHuman, markTapCode, postActionFor, backTargetFor })) return;

    if (!writeService) {
      // ⭐ 埋点 P0 ②：原因码（写入口关着 —— 与"她填错了"分开，修法完全不同）
      markTapCode(res, 'write_disabled');
      return sendHuman(res, 503, {
        title: writeConfig.texts.writeDisabledTitle,
        body: writeConfig.texts.writeDisabledBody,
        requestId,
      });
    }
    try {
      // ── 加入本单 ────────────────────────────────────────────────────────────
      if (action === actions.addLine) {
        return handleAddLineOf({
          req, res, requestId, body, fields, realm, action, openId, writeConfig, service, writeService: scopedWriteService, addBackPath, notFoundPage, respondWriteFailure, scanTargetOf, backTargetFor, lookupInputOf, postActionFor, logInfo, logWarn, logError, sellableSizeTexts, DEFAULT_REALM,
        });
      }
      

      // ── 清空本单 ────────────────────────────────────────────────────────────
      if (action === actions.clearDraft) {
        return handleClearDraftOf({
          req, res, requestId, body, fields, realm, action, openId, writeService: scopedWriteService, backTargetFor, postActionFor, logInfo, logWarn, logError, sellableSizeTexts, DEFAULT_REALM,
        });
      }
      

      // ── 第 2 步【提交整单付款】⇒ **走既有那条诚实钱路**（不做第二套账 ✗）─────────────
      //    `followup.addPayment(...)` = 工作台「补记收款」用的同一条链路（`routes/workbench.js:215` ✓）
      //    🔴 三条红线：① 只有**写成功**才说"已收" ✓ ② 没填 ⇒ 待补充（不是失败）✓
      //                ③ 幂等沿既有 `requestId`（**不自造** ✓）
      if (action === (config.paymentStep?.payAction || 'payment_pay')) {
        return handlePaymentPayOf({
          SalesFollowupService, asList, backTargetFor, body, candidatePaymentMethods, config, fields, fillWriteText, invalidateInventorySnapshot, logError, logInfo, logWarn, markRealmUsed: markRealmUsedForPage, openId, openIdOf, parsePaymentRows, realm, realmOfAction, req, requestId, res, respondSettlementBlock, respondWriteFailure, sellableSizeTexts, sendHuman, sendPaymentStep, service, voucherPayments, writeConfig, writeService: scopedWriteService, options, lookupInputOf, salesAsync,
        });
      }

      // ── 提交销售单 ──────────────────────────────────────────────────────────
      if (action === actions.submitOrder) {
        return handleSubmitOrderOf({
          asList, backTargetFor, body, buildWriteContext, candidatePaymentMethods, config, fields, fillWriteText, invalidateInventorySnapshot, logError, logInfo, logWarn, lookupInputOf, markRealmUsed: markRealmUsedForPage, openId, openIdOf, parsePaymentRows, postActionFor, realm, realmOfAction, renderScan, req, requestId, res, respondWriteFailure, salesAsync, sellableSizeTexts, sendHtml, sendHuman, sendPaymentStep, service, writeConfig, writeService: scopedWriteService, nextOrderNo: () => salesRuntime.orderNoCache.next(),
        });
      }
      // 🔴 2026-12-07：采购退货动作（`return_purchase`）随扫码采购退货整条退场删除。

      // ⭐⭐ 2026-10-14：**所有动作分支都不匹配 ⇒ 照旧给人话**（`unknownActionFailure`）——
      //   ⚠️ 拆验收那几刀时，这个**通用兜底调用点**被连带摘掉过 ✗ ⇒ 症状：未知动作的 POST
      //      **永远没人应答** ⇒ 客户端 `fetch` 挂住 ≈301 秒 ✗（`test/scanPageWrite.test.js` 的 ⑨ 抓到 ✓）
      //   ⇒ 这里按 HEAD 的原样补回（**产品行为修复** ✓ 不是改测试绕开 ✗）
      return unknownActionFailure(req, res, requestId, action);
    } catch (error) {
      // 走到这里说明是**没预料到**的异常（写服务内部已把业务失败都收敛成人话结果）。
      if (isDataNotReady(error)) {
        res.set('Retry-After', '5');
        return sendHuman(res, 503, {
          title: config.texts.busyTitle, body: config.texts.busyBody, requestId,
        });
      }
      return respondFailure(res, error, requestId);
    }
  });


};

module.exports = { installScanPageActionRoutes };
