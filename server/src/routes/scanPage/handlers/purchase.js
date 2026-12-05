'use strict';
// ⭐⭐ 2026-10-29：提交成功 = 统一 toast 共用件（与销售/多货同一份实现）。
const { redirectWithSubmitToast } = require('../../../utils/submitToast');
const { sumReturnAmountCents } = require('../multiItem');
const { toCents } = require('../../../utils/money');
const { groupItemsBySupplier } = require('../../../services/supplierSubmissionSplit');
const { ASYNC_JOBS } = require('../../../config/asyncJobs');
const { soldOutCandidates } = require('../../../services/stockDelistCandidates');
const { STOCK_DELIST } = require('../../../config/stockDelist');
const { sellableCountOf } = require('../../../views/scanPageRealm');

/** 本款库存记录数（与销售侧同一个口径：门盒/样品/空状态都算记录）。 */
const returnStockTotalOfView = (view) => (Array.isArray(view?.rows) ? view.rows : [])
  .filter((row) => !row?.unknown_size && String(row?.size_text ?? '').trim())
  .reduce((sum, row) => sum + Number(sellableCountOf(row, view.columns) || 0), 0);

/**
 * 扫码路由核心深拆 P0：**采购退货**提交分支（从 `routes/scanPage/index.js` 搬出，**只搬不改**）。
 * 调用方只传显式 ctx（不再读路由闭包）；分支体逐字搬移，调用顺序/日志/文案/状态一个未动。
 *
 * ⚠️ 2026-12-02（业务负责人批准）：单货品「补货」分支（`handleReplenish`）**已删除** ——
 *   页面 2026-11-27 退场后它没有任何入口，只留下一个 HTTP 仍可触发的写库口子；
 *   补货现在只走工作台采购页（`procurementPageSubmitService` → 多货品引擎）。
 */

async function handlePurchaseReturn(ctx) {
  const { action, backTargetFor, body, buildWriteContext, clearReturnDraft, fields, invalidateInventorySnapshot, markRealmUsed, mergeFirstItemEntries, multiItemOrderConfig, notFoundPage, openId, openIdOf, parseMultiItemGroups, purchaseAmountInvalid, purchaseAmountInvalidPage, purchaseAmountMissing, purchaseAmountMissingPage, purchaseEntryInvalidPage, purchaseEntryViolation, purchaseWriteDisabledError, realm, realmOfAction, renderScan, req, requestId, res, respondWriteFailure, scanTargetOf, schedulePurchaseWrite, sendHtml, service, sessionIdOf, submitMultiItemOrder, writeConfig, config, parseReturnEntries, lookupInputOf, sendHuman, badNumberPage, respondFailure, unknownActionFailure } = ctx;
        const view = await service.lookup({ ...lookupInputOf(req), requestId });
        if (!view.found) {
          return notFoundPage(res, requestId, {
            number: view.number, fallback: view.fallback, realm, target: scanTargetOf(req),
          });
        }
        const entries = parseReturnEntries(body, fields, writeConfig);
        // 2026-12-05：每个货品自己的退货原因（选填；原文保留，最多配置上限）。
        const rawReturnReason = String(body[fields.returnReason] ?? '');
        const returnReason = rawReturnReason.trim()
          ? rawReturnReason.slice(0, Number(writeConfig.purchaseReturn.returnReasonMaxLength) || 200)
          : '';
        // ⭐⭐ 2026-10-14 晚（她逐字）：「**退货整单金额（必填），与补货同一套配置**」
        //   ⇒ 与补货**同一个**闸门（一套配置 ✓ 不写两套 ✗）：空 ⇒ 400 + 人话 + **零写入** ✓；
        //     ⭐ 2026-10-15：**不是数字**也拦（要落数字列 ⇒ 不许假成功 ✗）。
        // ⭐⭐ 2026-10-16（A2/A3 接线）：**传链路** ⇒ 按 `requiredByRealm.return` 取档 —— 她 2026-10-14
        //   「退货整单金额（必填）」＋ 2026-10-16「补货不问金额」⇒ **退货这一档仍是 `true`** ⇒
        //   空 / 非数字**照旧 400 + 人话 + 零写入** ✓（**她的口径：退货不受影响** ✓ 判据一个字没放宽 ✗）。
        //   ⚠️ **逐字传档位键 `'return'`** —— ⚠️ **不是** `'purchase_return'`（那是页面的领域 id，
        //     `views/scanPageRealm.js` 的 `PURCHASE_RETURN_REALM`）★ 两者**故意不同名**：
        //     档位键由 `config/scanWrite.js` 的三个 `readFlag`（`…_REPLENISH` / `…_RETURN` / `…_ACCEPT`）决定。
        //     传错 = 拿错档位（`requiredByRealm['purchase_return']` 是 `undefined` ⇒ 会退化成"要金额"）
        //     ⇒ 判据 `test/purchaseAmountRealmWiring.test.js` 的 AC-PAWIRE2 **逐字**钉住这两处 ✓。
        if (purchaseAmountMissing(body, 'return')) return purchaseAmountMissingPage(req, res, requestId, realm);
        if (purchaseAmountInvalid(body, 'return')) return purchaseAmountInvalidPage(req, res, requestId, realm);
        // ⭐⭐ 2026-10-16（口子收尾）：与补货那条**同形** —— **尺码 / 数量 / 空单**也在这里当场拦
        //   （判据同一份真源 `config/scanPurchaseEntryRules.js` == 写层
        //    `services/scanWriteService.js:1556-1585`，逐字同源 ✓）。
        //   🔴 同样**必须在 `schedulePurchaseWrite(…)` 之前**：命中 ⇒ 400 + 写层那一句人话
        //     ＋ **零写入** ＋ **一次后台都不排** ✓。
        const returnViolation = purchaseEntryViolation({ chain: 'purchase_return', entries });
        if (returnViolation) {
          return purchaseEntryInvalidPage(req, res, requestId, realm, returnViolation);
        }
        // ⭐⭐ 2026-10-15 **③ 写入已落地**（她裁决 ⓐ「复用「发生金额」」）——
        //   改前逐字：`// TODO(purchase-amount): 金额**还没落表** —— 落哪一列**待她裁决**（同上，
        //             采购明细没有金额列、「发生金额」已被"到货核对"占用）⇒ 不自己挑列写 ✗。`
        //   改后逐字：**TODO 删掉**，改成下面这一句 + 把金额透传给既有写服务：
        //     `orderAmount: String(body[fields.purchaseAmount] ?? '').trim(),`
        //   依据：她 2026-10-14 晚「退货整单金额（必填），与补货同一套配置」＋ 2026-10-15 裁决 ⓐ
        //     （落点 = `purchaseOrderBatch.actualAmount`）；⚠️ **退货这条独占该列**（只读核过：
        //     退货批次建行时不写「到货状态」⇒ 不进到货清单 ⇒ 不会被到货核对覆盖）✓
        //   ⚠️ 写库仍在**既有**构件里：`scanWriteService.submitPurchaseReturn` → `purchaseReturnService`
        //     → `purchaseOrderBatchService.writeOrderAmount`（**不新开写库路径** ✗）；
        //     同一把 `submitKey` 幂等（批次行只建一条、金额是同一个值 ⇒ 不累加）✓
        // ⭐⭐ 2026-10-16（task-52 · ②-⑭ 接线）：与补货那条**同形** —— **金额 / 单号认出与否**
        //   留在这里（同步 ✗）、**写库丢给后台那一跑**（她先拿到统一成功页 ✓）。
        const disabledError = purchaseWriteDisabledError(writeConfig.purchaseReturn, writeConfig.texts);
        if (disabledError) return respondWriteFailure(res, disabledError, requestId);
        // ⭐⭐ 2026-10-16（task-59 · 路由半）：**一单多货品**（退货）—— 与补货那条**同形** ✓
        //   · 首件 = 当前这一款，`entries` 由这里合并进去（**只合并一次** ✓ 见 `mergeFirstItemEntries`）；
        //   · 🔴 **整单金额**（退货必填）由 `submitMultiItemOrder` 写进草稿 `order_amount`
        //     —— 空 / 非数字**上面已经同步拦过**（400 + 人话 + 零写入 ✓），这里不重复判 ✗；
        //   · 🔴 **超库存**：本刀**不传**引擎的 `stockView` ⇒ 逐行"退能退的"仍由**既有写入件**
        //     落地（与今天 N=1 同一条通路 ✓）；差额照旧只在写入件返回值 / 日志里（**已知取舍**，
        //     与今天 N=1 那条路一致 —— 见下面那句"差额这一刻还没有"✓），**本刀不把它搬到页面上**
        //     （那要新文案 ⇒ 越界 ✗）。
        //   · 🔴 **`≤1` 组一个字都不变** ⇒ 照旧走下面那条老路径 ✓。
        const groups = mergeFirstItemEntries(parseMultiItemGroups(body, multiItemOrderConfig), entries);
        // 当前页的退货原因属于首件（其它件在加货时已各自存进草稿）。
        if (groups.length) groups[0].return_reason = returnReason;
        // 2026-11-27：多货品退货按唯一 record ID 汇总各页金额（分）；
        // 缺任何一件 ⇒ 当场 400，绝不按 0 或只取最后一页。
        const currentReturnAmount = String(body[fields.purchaseAmount] ?? '').trim();
        // 2026-11-27：当前页是最后一双时，她不会点「加货」，直接提交。
        // 必须把当前页金额写回**当前 record ID**；只写整批 order_amount 会让出图
        // 对当前这件取不到金额，回退成整批合计（如 60182 应 60，却显示 180）。
        if (groups.length > 1 && String(currentReturnAmount).trim() !== '') {
          const currentCents = toCents(currentReturnAmount);
          if (currentCents !== null) groups[0].amount_cents = currentCents;
        }
        const amountSum = groups.length > 1
          ? sumReturnAmountCents(groups, currentReturnAmount)
          : { ok: true, totalCents: toCents(currentReturnAmount) };
        if (!amountSum.ok) return purchaseAmountMissingPage(req, res, requestId, realm);
        const returnOrderAmount = String(amountSum.totalCents / 100);
        // 2026-11-27：多供应商 ⇒ 按采购页同一套“一次提交拆独立批次”逻辑分组；
        // 单供应商仍走原路径（行为尽量不变）。
        const supplierBuckets = groups.length > 1 ? groupItemsBySupplier(groups) : [];
        const supplierGroups = supplierBuckets.length > 1
          ? supplierBuckets.map((bucket) => ({
            supplierRecordId: bucket.supplierRecordId,
            groups: bucket.items,
            amountCents: amountSum.bySupplier?.get(bucket.supplierRecordId || '__unassigned__') || 0,
          }))
          : null;
        // ⭐ 2026-11-26（卖完下架确认）：与销售共用同一纯函数 —— 快照（页面首次读到的记录数）
        //   减去本次退货数量；剩余 <= 0 才弹确认层。**不重新读库存**。
        const delistConfirmed = String(body[fields.delistConfirmed] || '').trim() === '1';
        const delistDecision = String(body.delist_decision || '').trim();
        const pickField = fields.delistPick || 'delist_pick';
        const pickedRaw = body[pickField];
        const pickedIds = (Array.isArray(pickedRaw) ? pickedRaw : String(pickedRaw || '').split(','))
          .map((id) => String(id || '').trim()).filter(Boolean);
        const delistIds = delistConfirmed && delistDecision !== 'skip' ? pickedIds : [];
        if (!delistConfirmed && STOCK_DELIST.prompts.purchaseReturn) {
          const items = [];
          if (groups.length > 1) {
            for (const group of groups) {
              const qty = (Array.isArray(group?.entries) ? group.entries : [])
                .reduce((sum, entry) => sum + (Number(entry?.quantity) || 0), 0);
              const snapshot = Number(group?.stock_total);
              if (group?.product_record_id && Number.isFinite(snapshot)) {
                items.push({ productRecordId: String(group.product_record_id), snapshotCount: snapshot, qty });
              }
            }
          } else {
            const qty = entries.reduce((sum, entry) => sum + (Number(entry?.quantity) || 0), 0);
            const fromBody = Number(body[fields.stockSnapshot]);
            const snapshot = Number.isFinite(fromBody) ? fromBody : returnStockTotalOfView(view);
            if (view.product_record_id) {
              items.push({ productRecordId: String(view.product_record_id), snapshotCount: snapshot, qty });
            }
          }
          const candidates = soldOutCandidates(items).map((candidate) => ({
            ...candidate,
            number: candidate.productRecordId === String(view.product_record_id || '')
              ? String(view.number || '')
              : String((groups.find((group) => String(group?.product_record_id || '') === candidate.productRecordId) || {}).number || ''),
            selected: STOCK_DELIST.confirm.defaultSelected !== false,
          }));
          if (candidates.length) {
            const confirmWrite = await buildWriteContext(req, view, realm, {
              delistConfirm: { candidates: candidates.slice(0, STOCK_DELIST.confirm.maxRows), body },
            });
            if (confirmWrite) {
              const html = renderScan(view, config, confirmWrite, realm, { userAgent: req.headers['user-agent'] });
              return sendHtml(res, 200, html);
            }
          }
        }
        if (groups.length > 1) {
          if (typeof clearReturnDraft === 'function') await clearReturnDraft(sessionIdOf(req));
          return submitMultiItemOrder({
            req, res, requestId, chain: 'return', groups,
            // 同上：按真实动作名修正（原来恒 undefined）。
            action: writeConfig.actions.purchaseReturn,
            orderAmount: returnOrderAmount,
            returnReason,
            supplierGroups,
            idempotencyBase: body[fields.submitKey],
            delistProductIds: delistIds,
          });
        }
        // 🔴 **同一把 `submitKey` 原样透传**（幂等责任在写层：本文件不拼、不加后缀 ✗）
        const returnSubmitKey = body[fields.submitKey];
        //   ⚠️ 金额入参**逐字不带**：金额闸门在**上面**已经判过（空 / 非数字当场 400 + 零写入 ✓），
        //      这里仍按改前的形状把金额透传给写层（它要落「发生金额」✓）。
        schedulePurchaseWrite({
          chain: 'purchase_return',
          requestId,
          submitKey: returnSubmitKey,
          context: { openId, requestId, number: view.number },
          // #948：统一任务记录 / 失败群通知要用的元数据（**不进**写库入参）
          jobMeta: {
            ownerOpenId: openId, orderNo: view.number, step: ASYNC_JOBS.texts.stepLabels.scanPurchaseReturn,
          },
          // ⚠️ 只给**写层要的那几个实参**（`requestId` / `submitKey` 由 `runRest` 原样带上 ✓）
          restInput: {
            openId,
            productRecordId: view.product_record_id,
            number: view.number,
            orderAmount: returnOrderAmount,
            ...(returnReason ? { returnReason } : {}),
            entries,
            delistProductIds: delistIds,
          },
        });
        // 已经排后台 ⇒ 当前页草稿不再需要；清掉，避免提交后又被回填。
        if (typeof clearReturnDraft === 'function') await clearReturnDraft(sessionIdOf(req));
        // ⭐ 退货**真的动了库存** ⇒ 立刻作废「实时库存」内存快照（她：库存必须准确）。
        invalidateInventorySnapshot(requestId, 'scan_purchase_return_submitted');
        markRealmUsed(openIdOf(req), realmOfAction(writeConfig.actions.purchaseReturn));
        // ⭐⭐ 2026-10-29：同补货 —— 提交收下 ⇒ **303 回工作台 + 统一 toast**（共用件）。
        //   ⚠️ 批次号 / 明细数 / **超库存差额**这一刻都还没有（后台那一跑才知道）⇒ 回执**不许**承诺 ✗
        //     —— 差额那件事仍在后台日志与会话 `last_error` 里（**已知取舍，见 PR 说明** ✓）。
        return redirectWithSubmitToast(res, {});
}

module.exports = { handlePurchaseReturn };
