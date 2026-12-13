'use strict';
// ⭐⭐ 2026-10-29：提交成功 = 统一 toast 共用件（与销售/补货/退货/多货同一份实现）。
const { redirectWithSubmitToast } = require('../../../utils/submitToast');
const { tapIdFromRequest } = require('../../../utils/correlationFields');
const { salesTradeTypeForStock } = require('../../../config/salesTradeTypePolicy');
const { prepareSubmitDraft } = require('../../../services/scanWrite/submitDraft');
const { resolveSaleSubmitPlan } = require('../../../services/scanWrite/saleSubmitPlan');
const { enqueueSaleAsync, salePrintProductsOf, parseGiftsJson } = require('../../../services/scanWrite/saleAsyncSubmit');
const { SAMPLE_PROMOTION } = require('../../../config/samplePromotion');
const { sellableCountOf } = require('../../../views/scanPageRealm');
const { soldOutCandidates, saleItemsOf } = require('../../../services/stockDelistCandidates');
const { STOCK_DELIST } = require('../../../config/stockDelist');

/**
 * ⭐ 2026-11-26（卖完下架确认）：本次提交用的库存快照。
 * 口径（业务负责人定稿）：**不重新读库存** —— 用页面渲染时带回来的 `stock_snapshot`；
 * 老页面 / 快照缺失时才退化为提交时 lookup 的数字，并如实打一条 warn（可观测，不静默）。
 */
const snapshotOfSubmit = ({ body, field, view, requestId, logWarn }) => {
  const fromBody = Number(body?.[field]);
  if (Number.isFinite(fromBody) && fromBody >= 0) return fromBody;
  const fallback = stockTotalOfView(view);
  logWarn('scan.delist.snapshot_missing', { request_id: requestId, value: fromBody, fallback });
  return fallback;
};

/** 本单总库存（所有非未知尺码的可卖数之和）；资金页下架候选依赖这个值。 */
const stockTotalOfView = (view) => (Array.isArray(view?.rows) ? view.rows : [])
  .filter((row) => !row?.unknown_size && String(row?.size_text ?? '').trim())
  .reduce((sum, row) => sum + Number(sellableCountOf(row, view.columns) || 0), 0);

/**
 * 扫码路由核心深拆 P2：销售提交（`submit_order`）分支（从 `routes/scanPage/index.js` 搬出，**只搬不改**）。
 * 调用方只传显式 ctx；分支体逐字搬移，调用顺序/日志/文案/状态一个未动。
 */

async function handleSubmitOrder(ctx) {
  const { asList, backTargetFor, body, buildWriteContext, nextOrderNo, candidatePaymentMethods, config, fields, fillWriteText, invalidateInventorySnapshot, logError, logInfo, logWarn, lookupInputOf, markRealmUsed, openId, openIdOf, parsePaymentRows, postActionFor, realm, realmOfAction, renderScan, req, requestId, res, respondWriteFailure, salesAsync, sellableSizeTexts, sendHtml, sendHuman, sendPaymentStep, service, writeConfig, writeService } = ctx;
        // ⭐⭐ 2026-10-11（**最终口径**）：总单层 = ①每件实收（同名重复 ⇒ 有序数组，下标 = 明细行）
        //    + ②**「付款情况」三档**（整单：全付（默认）/ 部分付 / 未付）
        //    + ③多笔收款（同名重复 ⇒ 两个数组按下标对齐）+ 「部分付」的实付多少。
        //    **原样交给写服务**，校验（含"全付必须相等"那条）在写服务里做 —— 路由不判业务。
        // 金额回落链 / 会话状态标记 / submitPending 的取值（含历史 P0 注释）已下沉到
        // `services/scanWrite/submitDraft.js`（2026-11-14 #48）：入口只拿上下文。
        const { submitSession, pendingDraftLines, bodyLineAmounts, lineAmounts, payments } =
          await prepareSubmitDraft({
            writeService, openId, body, fields, asList, parsePaymentRows, writeConfig,
          });

        // ⚠️ 2026-10-16（裁决=甲 · **窄化**）：**提交步维持原状** —— 只判"她带着的那份"里的空项；
        //   "空数组也算缺"那条**只留在资金页（跳过）那一支** ✓
        //   （理由：拦下的**原因码/人话**是她真机看到的东西 ⇒ 不许在没问她之前换掉 ✗）
        if (writeConfig.lineAmountRequired !== false
          && lineAmounts.some((value) => String(value ?? '').trim() === '')) {
          logWarn('scan.write.line_amount_required', { request_id: requestId, lines: lineAmounts.length });

return sendPaymentStep(res, req, {
            paymentMethods: await candidatePaymentMethods(req),
            realm,
            status: 400,
            notice: String(writeConfig.texts.lineAmountRequiredNote || ''),
            totalAmountText: 0,
            submitKey: writeService?.sessions?.submitKeyFor?.(openId, false, 'sale') || '',
            count: lineAmounts.length,
            lines: pendingDraftLines,
          });
        }
        const paymentStatus = String(body[fields.paymentStatus] || '').trim();
        const paidAmount = body[fields.paidAmount] ?? '';
        // ⭐⭐ 2026-10-12：**提交这一步的分阶段耗时** —— 真机被卡住 / 收过 504 之后要的
        //    "一查日志就知道卡在哪一步"。`timing` 是写服务的**可选出参**（只读时间、不进业务入参）。
        const saleTiming = {};
        // ⭐ 2026-10-12：整页只有**一个表单** ⇒ 提交这一下**天然带着**她在尺码区选中的那一双。
        //    本单为空时 ⇒ 「选尺码 + 提交」两下就是一张单（一单一笔的默认路径）；
        //    本单已有几双 ⇒ 这一项**忽略**（多笔必须显式点【再加一双】），
        //    判据在写服务里（`pendingLine` 只在本单为空时生效）。
        const submitLookupStartedAt = Date.now();
        const submitView = String(body[fields.size] ?? '').trim()
          ? await service.lookup({ ...lookupInputOf(req), requestId }).catch(() => null) : null;
        // `lookup_ms` = 提交前那一次"取商品"（缓存命中⇒很短；没命中⇒就是飞书那几读）。
        saleTiming.lookup_ms = Math.max(0, Date.now() - submitLookupStartedAt);
        // ⭐⭐⭐ 2026-10-16（task-53 · P0 **第二刀**）：「跳转资金页」的**前置判定** —— 缺尺码或金额 ⇒ 拦住。
        //
        // 业务负责人口径（逐字）：「算了，这样吧，**实收金额的输入框用户必须填写**，只有用户填了**尺码和金额**，
        //   才可以点击提交跳转到资金页，**不用做那个为空去单价的功能了**」
        //   ⇒ 判据 = **尺码已填 且 她填的实收金额已填**；缺任一 ⇒ **400 + 停在货品页 + 人话 + 零写入** ✓
        //
        // ⚠️ 落点三条理由（计划书 §1，都实测过）：
        //   ① **贴住那一个出口**（下面 `return sendPaymentStep(...)` 就是"点提交要跳资金页"的唯一出口）
        //      ⇒ 跳了就必须先过它，结构上不可能"跳了又拦" ✓；
        //   ② **不能往前挪**：`:1712` 起那几条更早的出口会连带罩住**幂等连点 / 重复提交 / 刷新 /
        //      资金页动作**（①刀那 6～13 条红就是挪早了 ✗）；
        //   ③ 仍在 `:1889` 那次 `service.lookup` **之后**（不挪动既有语句 ⇒ diff 最小 ✓）。
        //      ⚠️ 判定本体**不需要** `submitView` ⇒ **一次表都不读**（少一次飞书读 ✓）。
        //
        // ⚠️ 这是**独立的一块**：既有的那道闸门（`:1865` 的 `lineAmountRequired && lineAmounts.some(空)`）
        //    **一个字都没动**，新判定**没有**塞进那个 `if` 里 ✗（它是"她带着的那份里的空项"，
        //    与"缺尺码 / 缺金额 ⇒ 根本不许跳"是两件事）。
        //
        // ⚠️ 入口三条（缺一不进判定 ⇒ 不许拦）：
        //   ① `action === submitOrder`（资金页那颗是 `payAction` ⇒ 天然分开 ✓）；
        //   ② 这一发**不带收款字段**（带了 = 资金页那一跳 / 或本单流程还在往前走 ⇒ 不进 ✓）；
        //   ③ 会话标记 `paymentStep !== 'pending'`（她**再点一次** / 刷新与 ⑨ 同形 ⇒ 只能靠它
        //      区分"第一次点提交"与"已经放行过的重复提交" ✓）。
        const jumpGateHasPaymentField = asList(body[fields.paymentMethod]).length > 0
          || asList(body[fields.paymentAmount]).length > 0
          || asList(body[fields.lineAmount]).length > 0;
        const jumpGateIsFirstSubmit = String(submitSession?.sale?.paymentStep || '') !== 'pending';
        if (!jumpGateHasPaymentField && jumpGateIsFirstSubmit) {
          // 尺码 = 尺码区那一选（`body[fields.size]`）**或**本单草稿行里任一行有尺码
          //   （多行时这一发 body 不带 size ⇒ 必须看会话草稿行 ✓ 见 v2 计划 §3）。
          // ⚠️ 取舍（计划书 §6「配品行天生没有尺码」那一处）：本刀**按她字面**做 ——
          //   **尺码必须填**（不按 `requiresSize` 分叉）；"配品单"那条口子若要做，
          //   由她拍板后另开一刀（PR 里如实标注 ✓ 不擅自放宽 ✗）。
          const jumpGateHasSize = String(body[fields.size] ?? '').trim() !== ''
            || pendingDraftLines.some((line) => String(line?.size ?? '').trim() !== '');
          const jumpGateHasAmount = lineAmounts.some((value) => String(value ?? '').trim() !== '');
          if (!jumpGateHasSize || !jumpGateHasAmount) {
            // 日志：她（和我）"一查就知道卡在哪一段" ⇒ 与既有事件同一形状（不新造事件名 ✗）。
            logWarn('scan.write.jump_gate_blocked', {
              request_id: requestId, has_size: jumpGateHasSize, has_amount: jumpGateHasAmount,
            });
            return sendHuman(res, 400, {
              // 🔴 措辞从配置读（用户可见中文只许在 `src/config/**` ✗ 不许在本文件写死）：
              //   真源 = `config/scanPage.js` 的 `TEXTS.jumpGateNoticeTitle`（= 她这一刀的原话口径）。
              title: config.texts.jumpGateNoticeTitle,
              body: writeConfig.texts.lineAmountRequiredNote || '',
              requestId,
              // 「停在货品页」：回跳就是她自己扫的那一页（既有 `postActionFor` / `backTargetFor` ✓ 不新造 ✓）
              backPath: postActionFor(
                backTargetFor(req, decodeURIComponent(String(req.params.number || ''))), realm,
              ),
              backLabel: writeConfig.texts.submittedRecordAnother,
            });
          }
        }
        const submitStartedAt = Date.now();
        // ⭐⭐ 2026-10-14（业务负责人口径，逐字）：「**确认状态是资金那页点击了按钮之后，才算是用户确认了**」
        //   ⇒ 点「提交这一单」**只到资金页、一个字都不写表** ✗（不建单 / 不写明细 / 不动库存 ✓）
        //   ⇒ 把"这一单要写什么"**记进服务端会话** ✓（第二小步：点资金页按钮时才据此建单 ✓；刷新时 GET 也认它 ✓）
        //   ⚠️ 用**既有**会话机制（`saveSaleProgress` 的薄透传 `saveDraftLines` ✓ 不新造 ✓）
        // ⚠️ 2026-10-16 P0：`submitSession` / `pendingDraftLines` **已上移**到本分支开头
        //   （`lineAmounts` 的回落要用它 ✓）—— **这里不许再声明一次** ✗（重复声明 = SyntaxError）
                // ⚠️ 2026-10-16 P0：这一段 `saveDraftLines({ paymentStep:'pending', … })` **已上移到闸门之前** —— **这里不许再写第二份** ✗

        // ⭐ 资金页：还没建单 ⇒ `orderNo: ''`（**不编** ✗）· `count` 用草稿行数 ✓
        // ⭐⭐⭐ 2026-10-18（第 4 步提速 · 货品页那一屏）：**只建销售主表 + 单号**。
        //
        // 业务口径（本刀）：**货品页只建单，明细/收款/库存流水全留给资金页那一下** ——
        //   · 这一屏只写主表（「写入状态=未完成」由建单函数 `salesEntryService` 写）；
        //   · 页面成功跳资金页（带着她刚填的金额与那一双）；
        //   · 资金页提交时才一次写明细/收款/库存/收口。
        //
        // ⚠️ **成对迁移（改前逐字 → 改后逐字 → 依据）**：
        //   改前逐字：`deferFunds: true`（"货那一跑"：主表 + 明细 + 现货当场扣库存 + 销售状态；
        //     `payments: []`；后台异步那一跑）—— 线上实测这一跑 86s（明细 21.9s + 库存 64.5s），
        //     而她这时还在资金页等着 ⇒ 资金页那一发要排它的队（queue_wait 40.6s）⇒ 87s 白屏。
        //   改后逐字：`masterOnly: true` —— 只建主表 + 单号（一次 create ＋ 单号 alloc），
        //     明细/收款/流水一行都不写，也不转后台。
        //   依据 = 第 4 步目标（87s → ~15s）＋ `docs/issue-scan-sale-gift-ledger-latency-2026-10-18.md`
        //     §5 的耗时分解（后台货跑与资金页那一跑共用同一把串行队列，必须等它跑完）。
        // ⭐⭐ 2026-10-27（异步销售）：货品页**不再建主表、不再取号读整表**。
        //   只做三件事：把当前这一双放进会话草稿、必要时从本地缓存分配一个单号、回资金页。
        //   真正的飞书写入由资金页提交后的 worker 完成。
        let goodsOrderNo = '';

        let finalLines = Array.isArray(pendingDraftLines) ? pendingDraftLines.slice() : [];
        const currentSize = String(body[fields.size] ?? '').trim();
        const currentAmount = String(body[fields.amount] ?? '').trim();
        const currentProductId = String(submitView?.product_record_id || '').trim();
        const alreadyInDraft = currentProductId && currentSize && finalLines.some((line) => (
          String(line?.product_record_id || '') === currentProductId
          && String(line?.size || '') === currentSize
        ));
        // ⭐ 2026-11-26（卖完下架确认）：先按「页面快照 − 本单数量」判断，再决定是否落行。
        //   判据在共用纯函数里（销售/退货同一份）；这里只负责凑两样东西：快照 + 本单数量。
        const delistConfirmed = String(body[fields.delistConfirmed] || '').trim() === '1';
        const delistDecision = String(body.delist_decision || '').trim();
        const pickField = fields.delistPick || 'delist_pick';
        const pickedStoredField = fields.delistPicked || 'delist_picked';
        const pickedStoredRaw = body[pickedStoredField];
        // 优先读页面同步的隐藏列表；老页面没有它时仍兼容逐个 checkbox 的 name。
        const pickedRaw = (pickedStoredRaw !== undefined && pickedStoredRaw !== '')
          ? pickedStoredRaw
          : body[pickField];
        const pickedIds = (Array.isArray(pickedRaw) ? pickedRaw : String(pickedRaw || '').split(','))
          .map((id) => String(id || '').trim()).filter(Boolean);
        const submitSnapshot = submitView?.found
          ? snapshotOfSubmit({ body, field: fields.stockSnapshot, view: submitView, requestId, logWarn })
          : null;
        // 点了“同时下架”却一个都没勾：不许静默当成“不下架”继续，必须让她看见。
        if (delistConfirmed && delistDecision !== 'skip' && !pickedIds.length) {
          return sendHuman(res, 400, {
            title: writeConfig.texts.failedTitle,
            body: config.delistConfirmEmpty,
            requestId,
          });
        }
        const delistIds = delistConfirmed && delistDecision !== 'skip' ? pickedIds : [];
        if (!delistConfirmed && submitView?.found && currentSize && STOCK_DELIST.prompts.saleSubmit) {
          const items = saleItemsOf({
            lines: finalLines,
            current: { productRecordId: currentProductId, snapshotCount: submitSnapshot },
            alreadyInDraft,
          });
          const candidates = soldOutCandidates(items).map((candidate) => ({
            ...candidate,
            number: candidate.productRecordId === currentProductId
              ? String(submitView.number || '')
              : String((finalLines.find((line) => String(line?.product_record_id || '') === candidate.productRecordId) || {}).number || ''),
            selected: STOCK_DELIST.confirm.defaultSelected !== false,
          }));
          if (candidates.length) {
            const confirmWrite = await buildWriteContext(req, submitView, 'sales', {
              // 二次提交 = 原 body 原样回显（渲染层负责），确认层只多两个字段：
              // delist_confirmed=1 + 勾中的 delist_pick。
              delistConfirm: { candidates: candidates.slice(0, STOCK_DELIST.confirm.maxRows), body },
            });
            if (confirmWrite) {
              logInfo('scan.sale.delist_confirm.shown', {
                request_id: requestId, candidate_count: candidates.length,
                product_ids: candidates.map((item) => item.productRecordId).join(','),
              });
              const html = renderScan(submitView, config, confirmWrite, 'sales', { userAgent: req.headers['user-agent'] });
              return sendHtml(res, 200, html);
            }
          }
        }
        if (!alreadyInDraft && submitView?.found && currentSize) {
          const inStock = sellableSizeTexts(submitView).has(currentSize);
          const added = await writeService.sessions.addLine(openId, {
            kind: 'shoe',
            number: String(submitView.number || '').trim(),
            item_no: String(submitView.item_no || '').trim(),
            color: String(submitView.color || '').trim(),
            product_record_id: currentProductId,
            size: Number(currentSize),
            trade_type_code: salesTradeTypeForStock({ inStock }),
            amount: currentAmount,
            // ⭐ 2026-11-26：存**页面快照**（不是提交时重新 lookup 的数）—— 资金页/退货也要用同一份。
            stock_total: Number.isFinite(submitSnapshot) ? submitSnapshot : stockTotalOfView(submitView),
            gift: String(body[fields.gift] ?? '').trim(),
            sample_promotion_size: String(body[SAMPLE_PROMOTION.field] || '').trim(),
            added_at: new Date().toISOString(),
          });
          if (!added?.ok) {
            return sendHuman(res, 400, {
              title: writeConfig.texts.failedTitle,
              body: writeConfig.texts.failedBody || '',
              requestId,
            });
          }
          finalLines = added.session?.sale?.lines || finalLines;
        }
        // ⭐ 2026-10-29：把逐件实收写回草稿行本身 —— 唯一真源 = sale.lines[].amount。
        //   `line_amount` 表单按已有行下标对应；当前这一双的金额在 addLine 时已经带上。
        const explicitLineAmounts = bodyLineAmounts.length ? bodyLineAmounts : [];
        // ⚠️ 2026-11-15 线上 P0：这里原来引用了一个在 2026-10-29 重构里已被删除的旧变量
        //   ⇒ 每次提交都 ReferenceError（进程 unhandled_rejection，页面一直停在"正在提交"）。
        //   当前行的金额就是上面已取好的 `currentAmount`（来自 fields.amount），直接复用。
        const singleLineAmount = currentAmount && finalLines.length === 1 ? [currentAmount] : [];
        const amountSource = explicitLineAmounts.length ? explicitLineAmounts : singleLineAmount;
        if (amountSource.length) {
          finalLines = finalLines.map((line, index) => {
            const raw = String(amountSource[index] ?? '').trim();
            return raw ? { ...line, amount: raw } : line;
          });
          await writeService.saveDraftLines?.(openId, { lines: finalLines });
        }
        const sessionNow = await writeService.sessions.get(openId).catch(() => null);
        goodsOrderNo = String(sessionNow?.sale?.order_no || '').trim();
        if (!goodsOrderNo) {
          if (typeof nextOrderNo !== 'function') {
            return sendHuman(res, 500, {
              title: writeConfig.texts.failedTitle,
              body: writeConfig.texts.failedBody || '',
              requestId,
            });
          }
          try {
            const allocated = await nextOrderNo();
            goodsOrderNo = String(allocated?.orderNo || '').trim();
            await writeService.sessions.saveSaleProgress(openId, { order_no: goodsOrderNo });
          } catch (error) {
            logError('scan.sale.order_no.allocate_failed', { request_id: requestId, error: String(error.message || error) });
            return sendHuman(res, 500, {
              title: writeConfig.texts.failedTitle,
              body: writeConfig.texts.failedBody || '',
              requestId,
            });
          }
        }
        const submitDoneAt = Date.now();
        logInfo(writeConfig.events.saleTiming, {
          request_id: requestId,
          phase: writeConfig.timing.phase.request,
          ok: true,
          code: '',
          order_no: goodsOrderNo,
          reused: false,
          partial: false,
          lines: lineAmounts.length,
          master_only: false,
          local_order_no: true,
          submit_ms: Math.max(0, submitDoneAt - submitStartedAt),
          queue_wait_ms: 0,
          lookup_ms: Number(saleTiming.lookup_ms) || 0,
          prepare_ms: Number(saleTiming.prepare_ms) || 0,
          master_ms: 0,
          status_ms: 0,
          detail_ms: 0,
          stock_ms: 0,
          finalize_ms: 0,
        });
        // ⭐ 2026-11-18（业务负责人）：整单实收全 0 ⇒ 货品页直接异步建单，不跳资金页。
        //   去向由配置声明（`sale.submitPlans`），这里只按 action 做映射，不写 `if (金额 === 0)`。
        const planAmounts = finalLines.map((line) => String(line?.amount ?? '').trim());
        const submitPlan = resolveSaleSubmitPlan({
          lineAmounts: planAmounts,
          salesAsyncEnabled: Boolean(salesAsync),
          config: writeConfig,
        });
        if (submitPlan.action === 'async_sale') {
          if (!goodsOrderNo) {
            return sendHuman(res, 400, {
              title: writeConfig.texts.failedTitle,
              body: writeConfig.texts.failedBody || '',
              requestId,
            });
          }
          const payloadLines = finalLines.map((line) => ({
            productRecordId: line.product_record_id,
            size: line.size,
            tradeTypeCode: line.trade_type_code,
            actualAmount: line.amount,
            number: line.number,
            itemNo: line.item_no,
            color: line.color,
            kind: line.kind,
            gift: line.gift,
            samplePromotionSize: line.sample_promotion_size,
          }));
          const outcome = await enqueueSaleAsync({
            salesAsync,
            writeService,
            openId: openIdOf(req),
            submitKey: String(body[fields.submitKey] || ''),
            orderNo: goodsOrderNo,
            gift: body[fields.gift],
            // 2026-12-09：结构化赠品（配品 recordId + 数量）随任务入队，销售成功后逐件写「赠品管理」。
            gifts: parseGiftsJson(body[fields.giftsJson]),
            remark: String(body[fields.remark] ?? '').trim(),
            lines: payloadLines,
            // 0 元单：不写任何收款明细 ⇒ S交易明细 0 条。
            payments: [],
            tapId: String(tapIdFromRequest(req).tap_id || ''),
            printProducts: salePrintProductsOf(finalLines),
            requestId,
            // ⭐ 2026-11-26：0 元直达也要把货品页确认的下架意图带上（原来这里漏传 ⇒ 直接被丢弃）。
            delistProductIds: delistIds,
          });
          if (!outcome.ok) {
            return sendHuman(res, outcome.status || 500, {
              title: writeConfig.texts.failedTitle,
              body: writeConfig.texts.failedBody || '',
              requestId,
            });
          }
          if (outcome.printPromptUrl) {
            res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            return res.redirect(303, outcome.printPromptUrl);
          }
          return redirectWithSubmitToast(res, { orderNo: goodsOrderNo });
        }
        // 2026-11-27：货品页确认的下架 ID 先落会话；/pay 是独立 GET，只有会话能把它带回资金页。
        if (writeService?.sessions?.saveSaleProgress) {
          await writeService.sessions.saveSaleProgress(openIdOf(req), { delist_product_ids: delistIds });
        }
        // ⭐ 2026-12-04：这一次只回 303 去 /pay，资金页会自己再取收款方式。
        //   原来这里也 await candidatePaymentMethods(req) —— 线上 12:15 那次在
        //   timing 之后又干等 18.4 秒才渲染，就是这个“跳转前白取一次”。
        return sendPaymentStep(res, req, {
          redirectToPay: true,
          paymentMethods: [],
          realm,
          submitKey: body[fields.submitKey],
          count: finalLines.length,
          lines: finalLines,
          // ⭐ 2026-11-26：货品页已确认要下架的 recordId —— 带到资金页表单，付款提交时一起落意图。
          delistProductIds: delistIds,
          // ⭐ 2026-10-17 E（她逐字：「资金页要显示**总金额**」）：
          //   总金额 = 本单各行成交金额之和（**加完当前这一双之后的 finalLines**，不另算一份钱 ✗）。
          //   拿不到（全空 / 非数字）⇒ 空串 ⇒ 页面不渲染那一行（不编 ✓）。
          totalAmountText: (() => {
            const cents = (Array.isArray(finalLines) ? finalLines : []).reduce(
              (sum, line) => sum + Math.round(Number(String(line?.amount ?? '').trim() || 0) * 100), 0,
            );
            return cents > 0 ? (cents / 100).toFixed(2).replace(/\.00$/, '') : '';
          })(),
          // ⭐⭐ 2026-10-18（第 4 步 · 资金页精简）：**不再把单号带到资金页** ——
          //   她这一屏只要「总金额 + 收款行 + 赠品」（单号留在成功页/会话里，页面不再显示）✓
          //   （`orderNo` 不传 ⇒ `sendPaymentStep` 那一段 `orderNo ? …` 天然不渲染 ✓ 文案/字段一个没改）
        });
        // eslint-disable-next-line no-unreachable
        // 2026-12-13：人员字段必须用「读花名册的那个应用」的 open_id ——
        //   登录 open_id 与数据应用读到的 open_id 不是同一个名空间，直接写会 UserFieldConvFail。
        let actorOpenId = openId;
        try {
          const { getSessionUser } = require('../../feishuWebAuth');
          const { resolveActor } = require('../../../services/authorizationService');
          const { V1BitableGateway } = require('../../../services/v1BitableGateway');
          const actor = await resolveActor({
            gateway: new V1BitableGateway(), openId, name: getSessionUser(req)?.name,
          });
          if (actor?.openId) actorOpenId = actor.openId;
        } catch (_) { /* 兜底用登录 open_id */ }
        const result = await writeService.submitSale({
          openId,
          operatorOpenId: actorOpenId,
          requestId,
          submitKey: body[fields.submitKey],
          payments,
          lineAmounts,
          paymentStatus,
          paidAmount,
          timing: saleTiming,
          pendingLine: submitView?.found ? {
            productRecordId: submitView.product_record_id,
            number: submitView.number,
            itemNo: submitView.item_no,
            color: submitView.color,
            size: body[fields.size],
            amount: body[fields.amount],
            gift: body[fields.gift],
            samplePromotionSize: body[SAMPLE_PROMOTION.field],
            // 「现货 / 预订」的判据与页面上那两个分组**同一份**（写服务按既有判据推编码）。
            inStock: sellableSizeTexts(submitView).has(String(body[fields.size] ?? '').trim()),
            // 让资金页/草稿恢复后仍能算下架候选（最后一双卖完 = 本单数量等于总库存）。
            stockTotal: stockTotalOfView(submitView),
          } : null,
        }, { correlation: tapIdFromRequest(req) });
        // ⭐⭐ **一条**汇总（与 `scan.lookup.timing` 同一形状）：她按 `scan.sale.timing` grep
        //    就能看出"这一次提交卡在哪一段"，不必再靠猜。
                if (!result.ok) {
          // ⭐⭐ 2026-10-12：**建单成功、后面某一步（明细 / 收款 / 进度）抛错** ⇒ 如实说"半成"。
          //    🔴 判据用的是**既有**那一条：会话里已经落了主表 record_id（= 重试接着写的那条判据，
          //       见 `scanWriteService.submitSale` 里"建完立刻把 record_id 落进会话"那段）。
          //    🔴 **绝不许**显示"提交已成功"（她会以为钱货都落了）；也**不许**跟"一个字都没写"
          //       混为一谈（主表那条记录是真的落库了）⇒ 这一页给她**单号** + 怎么出去。
          if (result.code === 'sale_partial_failed') {
            const orderLine = fillWriteText(writeConfig.texts.submittedOrderLine, {
              orderNo: result.order_no || '—',
            });
            return sendHuman(res, 500, {
              title: writeConfig.texts.partialFailedTitle,
              body: fillWriteText(writeConfig.texts.partialFailedBody, {
                orderNo: result.order_no || '—',
              }),
              requestId,
              details: [orderLine],
              retryHint: writeConfig.texts.partialFailedRetryHint,
              // 怎么出去：回扫码页再点一次提交 —— 会接着**同一张单**写（幂等键 / 主表 id 都在会话里）。
              // ⭐ `/r` 底下「再录一单 / 回去再提交」要回**记录 ID** 那一页。
              backPath: postActionFor(
                backTargetFor(req, decodeURIComponent(String(req.params.number || ''))), realm,
              ),
              backLabel: writeConfig.texts.submittedRecordAnother,
            });
          }
          // ⭐⭐ 校验类失败（**核心那条：全付时每件实收合计 ≠ 收款合计**，以及付款情况 /
          //    收款行 / 每件实收本身的格式问题）⇒ **原地重渲染销售那一块**：
          //    差额人话挂在表单上方，她刚填的每件实收（在会话里）/ 付款情况 / 实付多少 /
          //    多笔收款（原样带回）都还在 —— 改一下再点提交即可。
          //    🔴 这一条**不写库**（写服务里那一段在校验之后才建主表），页面上也会把差额说清。
          if ((writeConfig.sale.formFailureCodes || []).includes(result.code)) {
            const view = await service.lookup({ ...lookupInputOf(req), requestId }).catch(() => null);
            if (view?.found) {
              const write = await buildWriteContext(req, view, 'sales', {
                paymentRows: payments, paymentStatus, paidAmount, errorText: result.message,
              });
              const html = renderScan(view, config, write, 'sales', { userAgent: req.headers['user-agent'] });
              return sendHtml(res, 400, html);
            }
          }
          return respondWriteFailure(res, result, requestId);
        }
        // ⭐ 销售单写成功 ⇒ **立刻作废**「实时库存」快照（她：库存必须准确，不是等 30 秒）。
        invalidateInventorySnapshot(requestId, 'scan_sale_submitted');
    // ⭐ 写成功 ⇒ 记住"她刚在销售里干过活"（下次**裸扫**默认还回这儿，除非她提交了 ⇒ 回销售 ✓）
    markRealmUsed(openIdOf(req), realmOfAction(writeConfig.actions.submitOrder));
        const texts = writeConfig.texts;
        const details = [
          fillWriteText(texts.submittedOrderLine, { orderNo: result.order_no || '—' }),
          fillWriteText(texts.submittedDetailLine, { count: result.detail_count || 0 }),
          // 🔴 2026-10-16（A2/A3）：原来这里还有**一句"下一步去哪"的提示**（她 2026-10-12 问过
          //   "那我接下来去哪补钱" ⇒ 当时加的）—— 她 2026-10-16 **逐字**：「（资金页那）三处提示
          //   【**全删**】……**全删就对了**」⇒ 那句**连键带两处引用一起删** ✓
          //   **塞回即红**：`test/saleSuccessHintRemoval.test.js` 的 AC-SNS1 / AC-SNS2
          //   ＋ 渲染面 = `test/scanSaleE2E.test.js` 的 AC-E2E-14 ✓。
        ];
        // ⑥ ⭐ 2026-10-11（A）：现货行"提交即交付 + 扣库存"**没扣成** ⇒ 给她一张**如实**的结果页
        //    （单子记上了 / 哪几双没扣成 / 怎么办），**不是**一句"没成功"把整件事说反。
        //    ⚠️ 这一单**没有**被记成"提交完成"（见 `scanWriteService.submitSale`）⇒
        //       照着重试那一句再点一次【提交这一单】，就会接着把没扣成的那几双扣掉。
        if (Number(result.stock?.failed || 0) > 0) {
          return sendHuman(res, 200, {
            title: texts.stockFailedTitle,
            body: fillWriteText(texts.stockFailedBody, {
              failed: result.stock.failed,
              reason: (result.stock.reasons || []).join('；'),
            }),
            requestId,
            details,
            retryHint: texts.stockFailedRetryHint,
          });
        }
        // ⭐⭐ 2026-10-13「金额两步走」第 2 步（业务负责人：**可写可不写** ✓）：
        //    提交成功 ⇒ **先落「整单付款」页**（三档横向 + 收款多行 + 赠品，可填可不填）
        //    ⇒ 她点【提交整单付款】（不填金额 = 未付）⇒ 走 `payment_pay` 动作 ⇒ 成功页 ✓
        //    🔴 未付提交 = 记成「待补充的信息单」：**不写收款 / 不说已收 / 也不报失败** ✓
        //    ⚠️ 2026-10-14：渲染搬去 `sendPaymentStep`（逐字搬迁 ✓ 提交与按钮两处共用 ✓）
        try {
          return sendPaymentStep(res, req, {
            paymentMethods: await candidatePaymentMethods(req),
            realm,
            submitKey: body[fields.submitKey],
            orderNo: result.order_no || '',
            count: result.detail_count || 0,
            lines: finalLines,
            reused: result.reused,
            // ⭐ 第 2 步的付款要写「收款明细」⇒ 用**这次提交就有**的主表 record_id（不反查 ✓）
            salesEntryRecordId: result.sales_entry_record_id || '',
          });
        } catch (error) {
          logError(config.events.failed, {
            request_id: requestId, reason: 'payment_step_render_failed', error: error.message,
          });
        }
        // ⭐⭐ 2026-10-29（业务负责人：「数据提交成功，后台自动写入，统一都是这个」＋「以后就没有成功页了」）：
        //   提交收下 ⇒ **303 回工作台 + 统一 toast**（共用件 `utils/submitToast.js`）。
        //   ⚠️ 正常情况下提交直接走 `sendPaymentStep`（资金页）；这里只是**资金页渲染抛错**时的兜底 ——
        //     兜底也必须是同一个回执，不许再退回一张"成功页" ✗。
        return redirectWithSubmitToast(res, { orderNo: result.order_no || '' });
}

module.exports = { handleSubmitOrder };
