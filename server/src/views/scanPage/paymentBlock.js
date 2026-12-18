const { SCAN_PAGE, MULTI_ITEM_RENDER_TEXTS, fillText } = require('../../config/scanPage');
const { REALM_TEXTS, saleSizeGroups, sellableCountOf } = require('../scanPageRealm');
const { realmScanConfigHtml } = require('../scanRealmScan');
const { escapeHtml } = require('./fields');
const { delistConfirmHtml } = require('./delistConfirm');
const { submitFeedbackAttrs, submitSubmittingElapsedText, submitSubmittingText } = require('./script');
const { exchangeDiffBlock } = require('./exchangeDiff');
const { retainedDeductionDiffBlock } = require('./retainedDeductionDiff');
const { samplePromotionHtml } = require('./samplePromotion');
const { SAMPLE_PROMOTION } = require('../../config/samplePromotion');
const { SALES_DRAFT } = require('../../config/salesDraft');


const hiddenField = (name, value) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;

/**
 * ⭐⭐ 2026-10-12：「她那次 400 是不是**旧页面**」这个问题，日志里答不了 ✗ ⇒ 让**页面自己说**：
 * 每个**写表单**都带一个隐藏的构建标识，她提交时随 body 回来 ⇒ warn 里就能看出来 ✓
 * ⚠️ **只加一个 hidden**（既有字段名 / 语义一个字不动 ✓）；不写死中文 ✓。
 */
const pageBuildField = () => hiddenField(
  SCAN_PAGE.pageBuildField || 'page_build', SCAN_PAGE.pageBuild || '',
);

const optionsHtml = (values, selected) => values
  .map((value) => `<option value="${escapeHtml(value)}"${String(value) === String(selected) ? ' selected' : ''}>${escapeHtml(value)}</option>`)
  .join('');

/** 本单里一行的人话（`货号 · N 码`）。 */
const draftLineText = (t, line) => fillText(t.draftItem, { itemNo: line.item_no || line.number || '', size: line.size });

// 销售表单的 id：本单行金额输入框现在渲染在**表单外面**（顶部本单条），
// 靠 HTML5 的 `form` 属性仍随这张表单提交 —— 表单与输入框必须用同一个 id。
const SALE_FORM_ID = 'scan-sale-form';

/**
 * ⭐⭐ 2026-10-11：**每件实收** —— 提交表单里**一行一双**，行尾一个数字输入框。
 *
 * 她的口径里这是第①层（每件）：`这一件实际收到多少` 是**她唯一要填的金额**；
 * 页面上**没有第二个金额输入框**（只有一个「实收金额」）。
 * ⚠️ 这些输入框同名重复（`fields.lineAmount`）⇒ POST 上来是**有序数组**，
 *    下标与本单的明细行一一对应（服务端按同一个顺序落「销售明细.实收金额」）。
 * ⚠️ 值来自会话（她加单时填过 / 上一次提交填过）—— `escapeHtml` 之后回填。
 */
const draftLinesHtml = (write) => {
  const t = write.texts;
  const fields = write.fields;
  const lines = write.draft?.lines || [];
  // ⭐ 2026-10-14 晚（她：「实收金额下的两行文字说明不需要」）⇒ 空态那句整条退场 ✗
  if (!lines.length) return '';
  const rows = lines.map((line) => {
    const label = t.lineAmountLabel;
    const value = line.amount === null || line.amount === undefined ? '' : String(line.amount);
    return `<div class="draft-line">
<span class="draft-line__text">${escapeHtml(draftLineText(t, line))}</span>
<input class="draft-line__amount" form="${SALE_FORM_ID}" name="${escapeHtml(fields.lineAmount)}" inputmode="decimal" value="${escapeHtml(value)}" placeholder="${escapeHtml(t.lineAmountPlaceholder)}" aria-label="${escapeHtml(label || '')}">
</div>`;
  }).join('\n');
  return `<div class="draft-lines">${rows}</div>`;
};

/**
 * 本单已加货品那一块（标题 + 每行金额输入）。
 *
 * 2026-11-26（业务负责人）：从销售表单里**整块搬到顶部本单条**（原"空白色块"的位置）。
 * ⚠️ 输入框带 `form="${SALE_FORM_ID}"` ⇒ 在表单外面也照旧随销售表单提交，金额不会丢。
 * ⚠️ 空本单 ⇒ 返回空串（那一块不渲染）。
 */
const draftLinesBlockHtml = (write) => {
  const lines = write?.draft?.lines || [];
  if (!lines.length) return '';
  return `<h3 class="multi-item__title">${escapeHtml(MULTI_ITEM_RENDER_TEXTS.title)}</h3>\n${draftLinesHtml(write)}`;
};

/**
 * ⭐⭐ 收款行的**预置规则**（纯函数；路由与渲染层共用同一份 —— 不写第二遍）。
 *   · 正常打开页面（`rows` 没给）⇒ 预置 `count` 行，**第一行默认选中「微信」**（她 2026-10-08 定的），
 *     其余行留空（空 = 这一行不用）；
 *   · 校验失败**原地重渲染**（`rows` = 她刚填的那几行）⇒ 原样带回来，行数补齐到 `count`
 *     —— ⚠️ 补齐的那几行**不注入默认方式**（她明明没选，替她选上就等于替她记账）。
 */
const buildPaymentRows = ({ count, defaultMethod, defaultAmount, rows } = {}) => {
  const given = Array.isArray(rows) ? rows : [];
  const total = Math.max(1, Number(count) || 1, given.length);
  return Array.from({ length: total }, (_, index) => {
    const row = given[index];
    if (row) {
      return {
        method: String(row.method || ''),
        amount: row.amount === undefined || row.amount === null ? '' : String(row.amount),
      };
    }
    return {
      method: given.length ? '' : (index === 0 ? String(defaultMethod || '') : ''),
      amount: index === 0 ? String(defaultAmount ?? '') : '',
    };
  });
};

/**
 * ⭐⭐ 2026-10-16 A2a：**「付款情况」三档单选（全付 / 部分付 / 未付）＋「实付多少」从页面上退场** ✓
 *
 * 改前逐字：这里原来有一个 `paymentStatusHtml(write)` —— 渲染 `<fieldset class="pay-status">`
 *   三个同名 `radio`（`name="payment_status"`，取值来自 `config/scanWrite.js` 的
 *   `texts.paymentStatusOptions`）＋「实付多少」那个 `input`（`fields.paidAmount`）。
 * 改后逐字：**这一块整个不渲染**（定义删除 ＋ 两处调用点去掉 ✓）——
 *   ⇒ 页面里**没有** `name="payment_status"`、**也没有**「实付多少」✓
 * 依据 = 她 2026-10-16 逐字（「加校验，别让他带着这三个单选提交」）的**前半刀**：
 *   页面与判据**都不再依赖档位**；**档位由金额自动定**（`config/saleSettlement.js` 的 `autoModeOf` ✓，
 *   路由 `routes/scanPage.js` 在资金页那一步用它 ✓）。
 * ⚠️ **本刀不拒绝**旧档位（请求里带着它照样能提交 ✓ —— 拒绝是 A3 ✓）；
 *    `config/scanWrite.js` 里的 `PAYMENT_STATUS` / `texts.paymentStatusOptions` **仍保留**
 *    （写服务与路由换档时还要用它们 ✓ 只是**不再渲染**成控件 ✗）。
 */

/**
 * ⭐⭐ 总单层的**多笔收款**（收款方式 + 金额，一行一笔）。
 *
 * 她的例子：「本次共收 500 = 微信 200 + 现金 300」⇒ 一行一笔、方式来自「收款方式管理」。
 * ⚠️ 这一页是**零 JS** 的原生表单 ⇒"可增删行"落地成"预置 N 行（`sale.paymentRowCount`），
 *    填了金额的行才算一笔，没填的行不用"（服务端同一个判据）。
 * ⚠️ 校验失败**原地重渲染**时，`write.paymentRows` 是**她刚填的那几行**（值原样回填）。
 */
const paymentRowsHtml = (write, opts = {}) => {
  const t = write.texts;
  const fields = write.fields;
  const rows = Array.isArray(write.paymentRows)
    ? write.paymentRows
    : buildPaymentRows({
      count: write.paymentRowCount,
      // ⭐ 2026-10-29：表驱动 —— 默认方式 = 表里第一项，不再回退到写死的「微信」。
      defaultMethod: (write.paymentMethods || [])[0] || '',
      defaultAmount: opts.defaultAmount,
    });
  const voucherMethods = new Set((write.voucherMethods || []).map((name) => String(name || '').trim()));
  const rowsHtml = rows.map((row, index) => {
    const method = String(row.method || '').trim();
    const isVoucher = voucherMethods.has(method);
    // 空行（她还没选）不设 required：这一行随后可能变成券行；普通行若留空由服务端拦。
    // 不在画廊层强制 required：收款方式可在本页切换，服务端会再校验普通行必填。
    const required = '';
    const remove = index > 0
      ? `<button type="button" class="btn payment-row__remove" data-payment-remove aria-label="${escapeHtml(t.paymentRemoveLabel || '')}">×</button>`
      : '';
    return `<div class="form-row form-row--pay" data-payment-row>
<select name="${escapeHtml(fields.paymentMethod)}" aria-label="${escapeHtml(t.paymentLabel)}">${optionsHtml(write.paymentMethods, row.method || (write.paymentMethods || [])[0])}</select>
<input name="${escapeHtml(fields.paymentAmount)}" inputmode="decimal"${required} min="0" placeholder="${escapeHtml(t.paymentAmountPlaceholder)}" aria-label="${escapeHtml(t.paymentAmountLabel)}" value="${escapeHtml(row.amount)}">
${remove}
</div>`;
  }).join('\n');
  const fixedHint = t.voucherAmountHint
    ? `<p class="hint" data-voucher-amount-hint>${escapeHtml(t.voucherAmountHint)}</p>`
    : '';
  return `${rowsHtml}${fixedHint}`;
};

/** 销售表单：**每件层**（加货 / 加配品）+ **总单层**（每件实收 + 付款情况 + 收款行 + 提交）。
 *
 * ⭐ 2026-10-10：卡片的说明标题（`saleHeading`，「销售（可以连着扫，最后一起提交）」）
 *   与「资金不是必填…」那句说明（`fundsPendingNote`）**都删掉** —— 子 tab 上已经写着「销售」，
 *   剩下的只留能填能点的（本单双数 / 尺码 / 每件实收 / 付款情况 / 收款行 / 按钮）。
 * ⭐⭐ 2026-10-11（**最终口径**）：
 *   · 每件**只有一个金额**：「实收金额」；
 *   · 总单加**「付款情况」三档**（全付（默认）/ 部分付 / 未付）+「实付多少」；
 *   · 收款明细**预置 1 行**（方式 + 金额，填了金额才算一笔）。
 */
const saleFormHtml = (view, write, page = {}, config = SCAN_PAGE) => {
  const t = write.texts;
  const fields = write.fields;
  const lines = write.draft?.lines || [];
  const draftForm = write.draftForm || {};
  const amountValueAttr = draftForm.amount ? ` value="${escapeHtml(draftForm.amount)}"` : '';
  const stockTotal = (Array.isArray(view?.rows) ? view.rows : [])
    .filter((row) => !row?.unknown_size && String(row?.size_text ?? '').trim())
    .reduce((sum, row) => sum + Number(sellableCountOf(row, view?.columns) || 0), 0);
  // ⭐ 2026-11-26：下架判断不再由本页前端算（`singleProduct/delistSaleQty` 已删）——
  //   改由 submit 路由按「页面快照 + 本单行」用共用纯函数判断，再把确认层渲染回来。

  const sizeInput = sizeGroupsHtml(view, draftForm.size);
  // ⭐ 2026-10-29：扫码页「流程配置」（`config/scanFlows.js`）—— 换款式等流程只声明差异：
  //   · 不显示"这一双的金额"输入（金额按货品单价算）；
  //   · 不出现"再加一双"（固定 1 双）；
  //   · 提交按钮文案 / 顶部提示可由 flow 配置覆盖；
  //   · flow.context 声明的上下文用隐藏字段原样带进 POST。
  const flow = page?.flow || null;
  const isDiffFlow = flow?.id === 'afterSalesExchange' || flow?.id === 'retainedDeduction';
  const goodsStep = (flow?.steps || []).find((step) => step.type === 'goods') || null;
  const hideAmountInput = goodsStep?.hideAmountInput === true;
  const hideAddLine = flow?.allowAddLine === false;
  const submitLabel = String(goodsStep?.submitLabel || '').trim();
  const flowBanner = String(goodsStep?.banner || '').trim();
  const flowContext = page?.flowContext || {};
  const flowContextHtml = Object.entries(flowContext)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `<input type="hidden" name="ctx_${escapeHtml(key)}" value="${escapeHtml(String(value))}">`)
    .join('');
  // 🔴🔴 2026-10-13（业务负责人：「我们先把**扫码页里的配品逻辑拿掉**，配品**改放在工作台里面**。
  //   也就是说，**扫码的时候就不用考虑配品信息了**」）—— 这一块（配品下拉 + 配品实收金额 + 那一颗
  //   【加入本单】）**已整块退场**，改到工作台去录（见 `docs/scan-sales-payment-flow-2026-10-13.md` 第六节）。
  //   ⚠️ **只是不再渲染**：`config/scanPage.js` 的那几条文案、`scanWriteService` 的配品能力、
  //      表的字段与历史数据**一个字都没动** ✓（AC-B1..B5/B7 那些**服务层**能力用例照旧全绿 ✓）
  //   ⚠️ 「备注（可不填）」（写进销售主表「赠品」）**仍在** —— 它在②里还要用 ✓ 见下面那个输入框。
  // 校验失败原地给她的那句话（差额）—— 没有就不渲染这一个块。
  const alert = String(write.errorText || '').trim()
    ? `<p class="form-alert">${escapeHtml(write.errorText)}</p>`
    : '';
  // 2026-11-26：已加的货品默认在**顶部本单条**（`page.draftLinesOnBar`）；只有本单条
  // 不展示它时（个别流程/兜底）才退回表单里，保证金额输入永远在页面上、且随本表单提交。
  const draftLinesInForm = page?.draftLinesOnBar === true ? '' : draftLinesBlockHtml(write);
  // 🔴🔴 2026-10-12（真机丢钱之后**合并**的）：原来这里是**两个 form** ——
  //    上面那个（尺码 + 加货）和下面那个（每件实收 + 付款情况 + 收款行 + 提交）。
  //    本单条还有**第三颗**不带钱的提交按钮 ⇒ 她在销售块填的钱被别的按钮吃掉 ⇒ `payment_count: 0`。
  //    ⇒ 现在**整页只有一个 form**：尺码 / 每件实收 / 付款情况 / 收款行 **都在里面**，
  //      两个按钮各自带 `action` 值（HTML 原生：提交按钮的 name=value 会进 POST）——
  //      **任何一颗按钮提交，钱字段都在**，结构上不可能再丢钱；而且零 JS。
  //    ⭐ 一单一笔 = 【选尺码】+【✅ 提交这一单（1 双）】**两下**；
  //      要多笔就点【再加一双】（本单计数 +1）。
  // ⚠️ 新文案缺省回落旧文案：渲染层**绝不因为少配一个 key 就把整块弄没了**
  //    （仓库里好几个用例自带最小 config —— 2026-10-12 实测：缺 `submitButtonCount`
  //      会让 `fillText(undefined)` 抛 ⇒ 整个销售块退化成一张空卡片）。
  const countLabel = fillText(t.submitButtonCount || t.submitButton, { count: Math.max(lines.length, 1) });
  // ══════════════════════════════════════════════════════════════════════════
  // ⭐⭐ 2026-10-16（task-59 · **销售也接上「一单多货」**）—— 业务负责人逐字：「**要：销售也接上**」
  //   ＋ Lead 裁决 **甲′**（逐字见 `test/multiItemOrderSalesChain.test.js` 的文件头）。
  //
  // 🔴 为什么**不复用** `multiItemBlockHtml`（那是补货 / 退货那一块）：
  //   既有判据 `test/multiItemOrderRender.test.js` 的 **AC-MIR1** 把它的调用点数成**恰好 2**
  //   ⇒ 销售这一块必须落在**这里**（本表单**本来就有一颗 `action=add_line` 的 submit** ✓）。
  //   判据文件头逐字写明了这条约束 ⇒ **不放宽那条判据** ✗。
  //
  // ⭐ "形状与补货一致"的**可执行**含义（两条，都不是"看着像"）：
  //   ① **同一份文案配置**（`MULTI_ITEM_RENDER_TEXTS` 的 `addButton` / `title` ⇒ **零新增中文** ✓）；
  //   ② **同一个 `data-multi-add` 钩子**（补货那块那颗入口的钩子 ✓）。
  //
  // 🔴 加货这一下**必须是本表单里的 submit**（`<form method="post">`）——
  //   补货/退货那颗是 `<a href="…?add=1">`（**GET ⇒ 天生带不走**她刚填的尺码/金额 ✗）；
  //   销售这张表单本来就是 POST 的表单 ⇒ **用它自己那颗既有 submit**（`action=add_line` ✓
  //   ⇒ 既有 `addSaleLine` ⇒ `session.sale.lines` ✓ **不新造写入口** ✗）。
  //
  // ⚠️ 2026-10-29：**没有开关**了（她：「不应该有配置按钮」）⇒ 只要这一单有明细就给那颗入口 ✓
  //   ⇒ 既有页面判据（`scanSaleAccessoryAndRemark` 等）与"N=1 逐字不变"都靠这个闸门 ✓。
  // ⚠️「已加的货品」标题**只在真的加了才出现**（本单为空时那一屏**逐字不变** ✓）；
  //   列表本身沿用**既有** `draftLinesHtml`（每行一个 `line_amount` 输入框 ⇒ 她填的钱看得见、改得动 ✓）。
  // ⚠️ 属性顺序**刻意**是 `data-multi-add` 在 `type="submit"` **之前**：
  //   判据 AC-SM-A 从 `data-multi-add` 那一处切到下一个 `>` 再核 `type="submit"` / `name` / `value`
  //   ⇒ 钩子必须出现在同一个元素**靠前**的位置（这不是风格问题，是判据切片的定义 ✓）。
  //
  // 🔴 **本单为空 ⇒ 这一屏逐字回到今天**（`t.addAnotherButton` ＋ **没有**任何新 DOM ✗）
  //   —— 这是"N=1 逐字不变"落在**页面**上的那一半（既有的领域渲染判据 AC-W1 / AC2 / AC5 / AC7
  //   都在空单下断言那一颗按钮的文字「再加一双」⇒ 本设计**一处都不动它们** ✓ 不需要成对迁移 ✓）。
  // ⭐ **本单已有货品 ⇒ 换那颗入口**（同一颗按钮、**同一个 `action=add_line`** ✓ 只是文案与钩子换成
  //   「＋ 再加一个货品」＋`data-multi-add`）—— **不新增第二颗同义按钮**（两颗一模一样的按钮更糟 ✗）。
  //   ⚠️ 2026-10-29：销售页按钮文案统一为「再加一双」，不再随本单是否已有货品变化。
  // ══════════════════════════════════════════════════════════════════════════
  // 🔴 2026-10-29：没有开关了 ⇒ 「再加一个货品」只要这一单有明细就给 ✓
  const multiItemAdd = lines.length > 0;
  // 候选尺码 = 实时库存里真的有记录、且至少有一条「门盒 / 空状态」可转成样品的尺码。
  // 只有样品 / 只有仓库的尺码不能做补样品候选（后端 promote 也只认门盒 / 空状态）。
  const promotableCountOf = (row) => (Array.isArray(row?.cells) ? row.cells : [])
    .reduce((sum, cell) => {
      const key = String(cell?.key ?? '');
      return sum + (key === SAMPLE_PROMOTION.texts.tagDoorbox || key === '' ? Number(cell?.count || 0) : 0);
    }, 0);
  // 2026-12-14：候选值必须带 productRecordId（组模式下是组内成员货品；单品模式是当前货品）。
  const derivedCandidates = (Array.isArray(view?.rows) ? view.rows : [])
    .filter((row) => !row?.unknown_size && Number(row?.total) > 0 && promotableCountOf(row) > 0)
    .map((row) => ({
      productRecordId: String(view?.product_record_id || ''),
      size: String(row.size_text),
      itemNo: String(view?.item_no || view?.number || ''),
    }));
  const sampleCandidates = Array.isArray(write?.sampleCandidates)
    ? write.sampleCandidates
    : derivedCandidates.filter((candidate) => candidate.productRecordId);
  // 2026-10-29：销售页只有一种加货文案，不随本单是否已有货品变化。
  const addLineLabel = t.addAnotherButton;
  // ══════════════════════════════════════════════════════════════════════════
  // ⭐⭐ 2026-10-16 21:1x（本卡 ·「**销售也弹扫码框**」）——「加货成功、303 回来这一发接着扫」
  //   的**销售那一份**（业务负责人当天 21:1x 弹窗拍板「**要，销售也弹扫码框**」✓）。
  //
  // 🔴 为什么**必须有这一块**（只改配置与那条 303 是不够的 ✗）：路由把"这一页该接着扫"喂进
  //   `page.realmScan` 之后，**是渲染层**把那句话交给页面脚本的 ——
  //   而 `views/scanRealmScan.js` 那一段脚本**只在页面上存在 `data-view="realm-scan-config"`
  //   这个宿主时才启动**（`layout.js` 也**按同一个标记**决定发不发那一段 `<script>` ✓）——
  //   补货 / 退货那一块一直有（`multiItemBlock.js` ✓），**销售这一块此前没有** ✗
  //   ⇒ 销售页即使带 `?scan=1` 回来也**不会弹**（这正是本卡要补的那一格 ✓）。
  //
  // 🔴 **与 `multiItemBlock.js` 那一份逐字同形**（同一份 `page.realmScan` 参数、同一处
  //   `<` ⇒ `\u003c` 的转义 —— CodeQL `js/incomplete-sanitization` 挡的就是"只过 escapeHtml"✗）。
  //   判据把这件事钉死：`test/salesRealmScan.test.js` 的 **AC-SR2b** 把**销售**与**补货**两边
  //   渲染出来的 `data-config` 逐字比一遍 ⇒ **哪一边漂了就红** ✓（不是"看着像" ✗）。
  //
  // 🔴 **只在 `page.realmScan` 非空时出**（= 开关开着 ＋ 这一页配了链 ＋ URL 上真带触发参数 ✓）
  //   ⇒ 其余任何时候**一个字节都不多** ✓ —— 页面一加载就弹相机那种坑从这里堵死 ✗（`AC-SR4`）。
  // ══════════════════════════════════════════════════════════════════════════
  const realmScanBlock = realmScanConfigHtml({
    configJson: (page.realmScan
      ? escapeHtml(JSON.stringify({
        realm: String(page.realmScan.realm || ''),
        // ⭐ 落点是**扫完那一刻现算**的（"扫到的是哪一件"服务端此刻不可能知道 ✗）——
        //   所以这里只给**参数**：领域键 / 记录路径段 / 本页来源 ＋ 认不出的上限 ✓
        origin: String(page.realmScan.origin || ''),
        realmQueryKey: String(page.realmScan.realmQueryKey || ''),
        // ⭐ 2026-10-17：`returnsToRealm=false` ⇒ 扫完**不加** `from=<领域>`（假配置接线）
        appendRealm: page.realmScan.appendRealm !== false,
        recordBasePath: String(page.realmScan.recordBasePath || ''),
        maxScannedLength: Number(page.realmScan.maxScannedLength) || 0,
        signaturePath: String(page.realmScan.signaturePath || ''),
        reportPath: String(page.realmScan.reportPath || ''),
        sdkTimeoutMs: Number(page.realmScan.sdkTimeoutMs) || 0,
        scanTimeoutMs: Number(page.realmScan.scanTimeoutMs) || 0,
        texts: page.realmScan.texts || {},
      }).replace(/</g, '\\u003c'))
      : ''),
    scanNow: page.realmScan?.scanNow === true,
  });
  const progressSubmitAttrs = isDiffFlow
    ? ''
    : ` data-progress-submit="1" data-submit-feedback="${escapeHtml(submitSubmittingText(write))}" data-submitting-elapsed="${escapeHtml(submitSubmittingElapsedText(write))}"`;
  return `<section class="card">${flowBanner ? `<p class="flow-banner">${escapeHtml(flowBanner)}</p>` : ''}
<p class="draft-count">${escapeHtml(fillText(t.draftHeading, { count: lines.length }))}</p>
<form id="${SALE_FORM_ID}" method="post" action="${escapeHtml(write.postAction)}" class="write-form" data-sample-candidates="${escapeHtml(JSON.stringify(sampleCandidates))}"${isDiffFlow ? ' data-exchange-form="1"' : ''}>
${hiddenField(write.fields.submitKey, write.saleKey)}${pageBuildField()}
${hiddenField(write.fields.stockSnapshot, Number.isFinite(stockTotal) ? String(stockTotal) : '')}
${hiddenField(SALES_DRAFT.hiddenFields?.number, view?.number || '')}${hiddenField(SALES_DRAFT.hiddenFields?.itemNo, view?.item_no || '')}${hiddenField(SALES_DRAFT.hiddenFields?.color, view?.color || '')}${hiddenField(SALES_DRAFT.hiddenFields?.productRecordId, view?.product_record_id || '')}
${hiddenField(write.fields.delistProductIds, '')}
${samplePromotionHtml()}
${sizeInput}
${hideAmountInput ? '' : `<div class="form-row"><label>${escapeHtml(t.amountLabel)}</label><input name="${escapeHtml(fields.amount)}" inputmode="decimal" required placeholder="${escapeHtml(t.amountPlaceholder)}"${amountValueAttr}></div>`}
${isDiffFlow ? '' : `<style>${REMARK_STYLE}</style><details class="size-group size-fold" data-remark-fold="1"${String(write.remarkValue || '').trim() ? ' open' : ''}><summary class="size-group__legend size-fold__summary"><span class="size-group__title">${escapeHtml(t.remarkLabel || '')}</span>${String(write.remarkValue || '').trim() && t.remarkFilledTag ? `<span class="tag tag--warning">${escapeHtml(t.remarkFilledTag)}</span>` : ''}</summary><div class="form-row form-row--remark"><textarea name="${escapeHtml(fields.remark || 'remark')}" maxlength="${Number(write.remarkMaxLength) || 200}" rows="2" placeholder="${escapeHtml(t.remarkPlaceholder || '')}">${escapeHtml(write.remarkValue || '')}</textarea></div></details>`}
${alert}
${draftLinesInForm}
${String(write.errorText || '').trim() ? `${paymentRowsHtml(write)}` : ''}
<!-- ⭐⭐ 2026-10-13（金额两步走）：整单那一组（档位 / 收款行 / 备注）**整块挪到第 2 步页**
     ⇒ 录入页只留：每双 颜色 · 尺码 · 这一双的金额 ✓（那一组的字段名与标签字面量一个都不许留，否则 AC-2S1/AC-1 会打红） -->
<!-- ⭐⭐ 2026-10-18（第 4 步提速）：录入页提交**只剩建主表**，但仍是同步请求 ⇒ 加一个
     data-progress-submit="1" 钩子：views/scanPage/layout.js 的提交进度脚本据它拦下这一次，
     先弹全屏遮罩再 fetch，响应回来 document.write 整页（成功页 / 资金页 / 400 提示页都照原样）。
     ⚠️ 只加**这一个属性**（按钮 name/value/文案一个字未动 ✓）；老环境没有 JS 照样走原生提交。
     ⚠️ 【再加一双】/【清空本单】那颗**不带**这个钩子 ⇒ 照旧是原来的 303 跳转（很快、不用遮罩）✓ -->
${flowContextHtml}${exchangeDiffBlock(flow)}${retainedDeductionDiffBlock(flow)}<button type="submit" class="btn btn--primary" name="${escapeHtml(fields.action)}" value="${escapeHtml(write.actions.submitOrder)}"${progressSubmitAttrs}>${escapeHtml(submitLabel || countLabel)}</button>
${hideAddLine ? '' : `<button${multiItemAdd ? ' data-multi-add' : ''} type="submit" class="btn" name="${escapeHtml(fields.action)}" value="${escapeHtml(write.actions.addLine)}"${submitFeedbackAttrs(write)}>${escapeHtml(addLineLabel)}</button>`}
<button type="button" class="btn" data-save-draft data-draft-step="goods" data-draft-saved="${escapeHtml(SALES_DRAFT.texts.saved)}" data-draft-failed="${escapeHtml(SALES_DRAFT.texts.failed)}" data-draft-empty="${escapeHtml(SALES_DRAFT.texts.empty)}">${escapeHtml(SALES_DRAFT.texts.save)}</button><span class="hint" data-draft-status></span>
</form>
${delistConfirmHtml({ order: write.delistConfirm, fields: write.fields, action: write.postAction, config: SCAN_PAGE })}${lines.length ? `<form method="post" action="${escapeHtml(write.postAction)}" class="write-form"${flow?.id === 'afterSalesExchange' ? ' data-exchange-form="1"' : ''}>
${hiddenField(fields.action, write.actions.clearDraft)}${pageBuildField()}
${hiddenField(fields.submitKey, write.saleKey)}
<button type="submit" class="btn btn--ghost"${submitFeedbackAttrs(write)}>${escapeHtml(t.clearButton)}</button>
</form>` : ''}${realmScanBlock}
</section>`;
};

/**
 * ⭐ 销售建单的**尺码两组**（业务负责人 2026-10-09：「选的是库存里面的 = 现货；不是 = 预订」）：
 *   · 第一组 = **有货（样品 + 门盒）**的尺码 ⇒ 选中它 = **现货**；
 *   · 第二组 = 该组（类别）**目前没有的**尺码 ⇒ 选中它 = **预订**。
 *
 * ⚠️ 分组**只来自视图模型**（`views/scanPageRealm.saleSizeGroups`）—— 页面上看到的两组
 *    与提交时判"现货 / 预订"用的是**同一份**（路由按同一份算 `inStock`）。
 * ⚠️ 没有一行 JS：两个 `<fieldset>` 里的 radio 都叫 `size`，选哪个就是哪个；
 *    每个可选项都是一整块（≥44px 命中区，见 STYLE 的 `.size-chip`）。
 * ⚠️ 视图模型里一行尺码都没有时（老数据 / 降级）退回 `write.sizes`，**不把页面空着**。
 * ⭐ 2026-10-10：「选这一组 = 现货 / 预订…」那两句说明与「（这一组 = 男 A · 38–48）」那句备注
 *    **都删掉** —— 组名 + 状态小标签 + 能选的尺码就够了。
 * ⭐⭐ 2026-10-11（业务负责人）：**一行 4 个码、卡上不显示数量**（四列网格见 STYLE 的
 *    `.size-chips`）——「你不用管数量，只要它实时库存表里面有，你显示就行」。
 *    ⇒ 这里**不再渲染 `size-chip__meta`**（原来它写着「N 双」/「预订」）：
 *       数量只在「库存」页看；「预订」已经在**组标题**那颗小标签上了，卡上不必每张重复。
 */
/**
 * 一个可选的尺码卡：尺码 + 状态标签（门盒/样品/空状态，不带数量）。
 * data-sample-only=1 只在**所有库存记录都是样品**时出现 ⇒ 弹窗脚本据此触发。
 */
const sizeChipHtml = (item, selectedSize = '') => {
  const states = Array.isArray(item?.states) ? item.states : [];
  const tags = states.map((state) => `<span class="size-chip__state" data-state="${escapeHtml(state.key)}">${escapeHtml(state.label)}</span>`).join('');
  const onlySample = states.length === 1 && states[0].key === SAMPLE_PROMOTION.texts.tagSample ? '1' : '0';
  const checked = String(item.size_text) === String(selectedSize) ? ' checked' : '';
  return `<label class="size-chip" data-size="${escapeHtml(item.size_text)}" data-sample-only="${onlySample}">
<input type="radio" name="size" value="${escapeHtml(item.size_text)}" required${checked}>
<span class="size-chip__size">${escapeHtml(item.size_text)} 码</span>${tags ? `<span class="size-chip__states">${tags}</span>` : ''}
</label>`;
};

const sizeGroupHtml = ({ id, heading, tag, tone, items, empty, selectedSize = '' }) => `
<fieldset class="size-group" data-stock-group="${escapeHtml(id)}">
<legend class="size-group__legend">
${String(heading || '').trim() ? `<span class="size-group__title">${escapeHtml(heading)}</span>\n` : ''}<span class="tag tag--${escapeHtml(tone)}">${escapeHtml(tag)}</span>
</legend>
${items.length
    ? `<div class="size-chips">${items.map((item) => sizeChipHtml(item, selectedSize)).join('\n')}</div>`
    : `<p class="hint">${escapeHtml(empty)}</p>`}
</fieldset>`;

/**
 * ⭐ 2026-10-14（她的最终口径）：「特殊码」折叠块 —— 原生 `<details>`（**零 JS** ✓）
 *   · **默认收起** ⇒ 浏览器原生：内容**不可见 + 不占布局高度** ✓（不用自己写 display:none ✗）
 *   · `<summary>` ≥44px（`--control-height`）⇒ 手机上点得到 ✓
 *   · 文案全走 `config.specialSizes.toggleLabel`（**渲染层不写死中文** ✗）
 *   ⚠️ 里面那张卡与外面**同规则**（`name="size"` 的 radio、`.size-chip` ⇒ 命中区一样 ✓）
 */
const specialFoldShellHtml = (items, inner) => {
  const cfg = SCAN_PAGE.specialSizes || {};
  if (cfg.foldable === false || !items.length) return '';
  const open = cfg.collapsedByDefault === false ? ' open' : '';
  return `
<details class="size-group size-fold" data-special-fold="1"${open}>
<summary class="size-group__legend size-fold__summary">
<span class="size-group__title">${escapeHtml(cfg.toggleLabel || '')}</span>
<span class="tag tag--warning">${escapeHtml(String(items.length))}</span>
</summary>
${inner}
</details>`;
};

/** 销售页那一块（#515）：折叠块里是**能选的尺码卡**（与外面同规则：`name="size"` 的 radio ✓） */
const specialFoldHtml = (items, selectedSize = '') => specialFoldShellHtml(items, `<div class="size-chips">${items.map((item) => sizeChipHtml(item, selectedSize)).join('\n')}</div>`);

/** 库存 / 补货共用：折叠块里的条目**只是事实**（尺码 + 数量），不是可点的卡 ✓ */
const specialFactsHtml = (items, v) => specialFoldShellHtml(items, `<ul class="size-fold__list">${items.map((item) => `
<li class="size-fold__item" data-folded-size="${escapeHtml(item.size_text)}">
<span class="size-fold__size">${escapeHtml(item.size_text)} 码</span>
<span class="size-fold__times">\u00d7</span>
<span class="size-fold__count">${escapeHtml(fillText(v.saleCountTemplate, { count: item.sellable ?? 0 }))}</span>
</li>`).join('')}</ul>`);

const sizeGroupsHtml = (view, selectedSize = '') => {
  const t = REALM_TEXTS;
  const groups = saleSizeGroups(view);
  const { inStock = [], prepaid = [], folded = [] } = groups || {};
  // ⭐⭐ 2026-11-08（业务负责人真机截图 · M2165|卡其|）：
  //   **三堆全空 ⇔ 这份数据「算不出尺码」**（编号第 3 段缺类别 ⇒ number_without_category 降级；
  //   且这一款在「实时库存」里一条记录都没有 ⇒ view.rows = []）—— **不是「没货」** ✗
  //   ⇒ 只给一句「核对编号」的人话；不画两个空组，也不拿旧句「没有可选的尺码」误导成没货 ✗。
  //   ⚠️ 2026-11-08 同刀删除旧的 `write.sizes` 回填：它与 `saleSizeGroups` **同一份 view.rows**
  //     （`flowHelpers.js` 的 `sizes` = view.rows map），实测改变不了结果 ⇒ 冗余路径删净 ✓
  //   ⚠️ 条件是「三堆」全空：只有特殊码缺货时 folded 非空 ⇒ 照常画两个组 + 折叠块（不吞 ✓）。
  if (!inStock.length && !prepaid.length && !folded.length) {
    return `<p class="hint" data-view="sale-sizes-unavailable">${escapeHtml(t.saleSizeUnavailable)}</p>`;
  }
  // ⚠️ 2026-10-11 起**不再算每个码的数量文案**（`countText` 已退场）：卡上只有尺码本身，
  //    数量只在「库存」页看；两组的分法由 `saleSizeGroups` 决定，一个字没变。
  return sizeGroupHtml({
    id: 'in_stock',
    heading: t.saleInStockHeading,
    tag: t.saleInStockTag,
    tone: 'success',
    items: inStock,
    empty: t.saleSizeEmpty,
    selectedSize,
  }) + sizeGroupHtml({
    id: 'prepaid',
    heading: t.salePrepaidHeading,
    tag: t.salePrepaidTag,
    tone: 'warning',
    items: prepaid,
    empty: t.saleSizeEmpty,
    selectedSize,
  }) + specialFoldHtml(folded, selectedSize);
};

/**
 * ⭐⭐ 2026-10-14 晚（业务负责人**逐字**）：「**只写一个整单金额**（一次填一个总额，**和补货一样**～）」
 *   ⇒ **退货运这一个渲染片段**（一个输入、一个总额 ✓ 不按行分填 ✗）：
 *     · 字段名来自 `fields.purchaseAmount`（= 配置 `PURCHASE_AMOUNT.field` 的唯一来源 ✓）；
 *     · 标签 / 占位来自 `texts.purchaseAmount*`（改文案只改配置 ✓ 不写死 ✗）。
 *   ⚠️ 这里是**唯一**一处画这个输入的地方 —— 将来改版式/加输入属性只改这一个函数
 *     （各抄一份 = 迟早改漏一个 ✗）。
 *
 *   🔴 2026-11-27：**补货扫码页已删除**（业务负责人：「采购页扫一扫要有；其他的补货不需要」）
 *     ⇒ 这一处现在**只服务退货**那一个表单（唯一调用方 = `returnBlock.js` ✓ 无条件调用）。
 *     补货那一侧（原来的按配置三元 ＋ 那个补货专用开关）**随页面一起退场** ✅
 *     —— 渲染层不许再出现补货专用的金额行开关（塞回 ⇒ `multiItemOrderRender` AC-MIR3 红 ✓）。
 *     ⚠️ 这里**刻意不把调用处的代码原文抄进注释**：本仓有**读源码数次数**的既有哨兵
 *       （`test/scanPurchaseAmountRequired.test.js` AC-PA5 ④ 数"那个片段被调了几次"），
 *       注释里抄一遍会让计数**凭空多出来** ⇒ 那是"注释把判据顶红"的假红 ✗。
 *     依据：她 2026-10-14 晚「**只写一个整单金额**」＋ 2026-10-16 真机（补货页不该再画金额）
 *       ⇒ 补货页退场后，"只剩退货一处"就是它的终态 ✓。
 *     ⚠️ **不是放宽**：这个函数**本身一个字没改**（退货的字段名/标签/占位逐字不变 ✓）。
 */


const REMARK_STYLE = '.form-row--remark { align-items: flex-start; } .form-row--remark textarea { flex: 1 1 auto; min-width: 0; min-height: calc(var(--control-height) * 2); padding: var(--space-2) var(--space-3); border: 1px solid var(--control-border); border-radius: var(--radius-sm); font-size: var(--font-size-base); font-family: inherit; background: var(--surface); resize: vertical; }';

const GIFT_ROW_STYLE = `/* gift rows: block section; one row = select + quantity + remove; empty by default */
.form-row--gift { display: block; }
.gift-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); margin-bottom: var(--space-2); }
.gift-head__label { flex: none; color: var(--text-secondary); font-size: var(--font-size-md); }
.gift-head__add { flex: 0 0 auto; width: auto; min-height: var(--control-height); margin-top: 0; padding: 0 var(--space-3); }
.form-row--gift [data-gift-rows] { margin-bottom: var(--space-2); }
.form-row--gift-row { display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2); }
.form-row--gift-row select { flex: 1 1 auto; min-width: 0; }
.form-row--gift-row input { min-width: 0; text-align: center; }
.form-row--gift-row [data-accessory-quantity],
.form-row--gift-row [data-gift-quantity] { flex: 0 0 15%; width: 15%; }
.form-row--gift-row [data-accessory-amount] { flex: 0 0 30%; width: 30%; }
.form-row--gift-row .btn { flex: 0 0 var(--control-height); width: var(--control-height); min-width: var(--control-height); margin-top: 0; padding: 0; }
.payment-row__remove { flex: 0 0 var(--control-height); width: var(--control-height); min-width: var(--control-height); margin: 0; padding: 0; }`;

module.exports = {
  buildPaymentRows,
  draftLinesBlockHtml,
  SALE_FORM_ID,
  hiddenField,
  pageBuildField,
  paymentRowsHtml,
  saleFormHtml,
  GIFT_ROW_STYLE,
  specialFoldShellHtml,
  specialFactsHtml,
};

/** 资金页赠品行样式（ASCII；挂在资金页内容里，不动全局 STYLE 行）。 */

