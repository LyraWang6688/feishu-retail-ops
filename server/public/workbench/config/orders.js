/**
 * 工作台【订单列表】的**唯一配置来源**（配置先行）。
 *
 * 业务负责人 2026-10-09（逐字）：
 *   「我们建一个**订单列表**吧……订单列表实际上就是**看销售情况**，包含这几项：
 *    **1. 销售单号  2. 具体销售明细  3. 收款情况**」
 *   「**工作台要对移动端友好**。……如果它在移动端进行**补收款、售后，以及二次交付**，
 *    这些都是可以的」
 *
 * ⚠️ 这里只放**路由 / 默认值 / 文案 / 候选清单**，不放逻辑。
 * ⚠️ **状态文案一个都不在这里造**：履约状态 / 收款状态直接来自
 *    `GET /api/workbench/sales/orders` 的 `fulfillment_status` / `payment_status`
 *    （既有口径，见 `services/salesProgressService.js`）。
 */

/** 面板文案（**只剩采购验收在用**；销售侧的旧列表/详情文案 2026-10-29 随旧前端一起删除）。 */
export const ORDERS_PAGE = {
  purchaseEmpty: '还没有采购单记录',
  // ⭐ 2026-11-09（业务负责人真机）：验收页**只展示「未到货」批次**（已到货不再展示）
  //   ⇒ 一个可验收的批次都没有时，用这句人话（不许大片空白 ✗）。
  arrivalEmpty: '当前没有未到货的批次，不用验收',
  // ⭐ 2026-11-09（业务负责人）：验收页按「供应商 → 采购日」分组、**不显示采购单号**
  supplierFallback: '未标注供应商',
  batchSummary: '{quantity} 双 · {products} 个货品',
  // 验收页第一层 = 供应商卡片（来自「供应商管理」）；第二层 = 该供应商的采购日（由远及近）
  supplierCardSummary: '{batches} 批 · {quantity} 双待验收',
  // 该供应商当前没有未到货批次（仍固定显示卡片）
  supplierCardEmpty: '暂无未到货',
  // 点进一个没有未到货批次的供应商时的空态
  supplierEmpty: '这个供应商暂时没有未到货的批次',
  // 日期分组标题：**只显示日期本身**（业务负责人 2026-11-09：不需要「采购日」三个字，但要有日期）
  purchaseDateUnknown: '日期未知',
};

/**
 * ⭐⭐ 2026-10-29：销售订单列表的入口卡（业务负责人定稿）——
 *   交割单（跳独立页）/ 售后单（扫码或输入货号→售后落地页）/ 草稿箱（真实列表）。
 * ⚠️ 卡片只显示 `label + icon`；`tag/tone` 已删除（页面从未渲染，留着只会误导）。
 */
export const AFTER_SALES_MANUAL_PAGE = '/workbench/manual-entry.html?realm=afterSales';

export const SALES_SECTIONS = [
  { key: 'pending', label: '交割单', icon: '🧾' },
  { key: 'afterSales', label: '售后单·扫描二维码', icon: '🛠️' },
  { key: 'afterSalesManual', label: '售后单·输入货号', icon: '⌨️' },
  { key: 'draft', label: '草稿单', icon: '📝' },
  // 2026-11-28：最近 5 天销售单核对 / 更正。
  { key: 'confirm', label: '确认单', icon: '✅' },
];

// 采购验收判据：发生行为编码稳定，不按中文名判断。
export const PURCHASE_ORDER_BEHAVIOR_CODE = 'PURCHASE_ORDER';
export const PURCHASE_IN_BEHAVIOR_CODE = 'PURCHASE_IN';

/**
 * 采购子 tab 的「验收到货」入口。
 * ⚠️ 「实际金额」是**既有必填口径**（业务负责人 2026-10-08：「金额这个是必填的，
 *    必须让用户填」）⇒ 按钮点开的是一个小表单。
 *    工作台这一下代表"按采购申请数全部到货"，**由她确认 / 可改**。
 */
export const ARRIVAL_CONFIRM = {
  // ⭐ 2026-10-16（她逐字：「数据表里已经没有到货文字说明（该列已从真表退场）了…你必须得删」）：
  //   原来是 `defaultAcceptanceText: '工作台 · 验收到货：…'`（写进「到货文字说明（该列已从真表退场）」的那个默认值）
  //   ⇒ **随那个输入框一起退场**（那一列在生产表里已经不存在 ⇒ 写了也没落点 ✗）
  // ⭐ 2026-11-09（业务负责人）：输入框里的示例改成「本次货款金额」
  amountPlaceholder: '本次货款金额',
};

/**
 * ⭐⭐ 2026-10-11（业务负责人**选定方案A**）：「**扫码验收**」入口。
 *
 * 她的流程（逐字要点）：手机上打开工作台 → 采购 → 验收到货 → 选【未到货】的那个报货号 →
 * 点【验收】⇒ 进入"**验收模式**"（连续扫）⇒ 每扫一个码 ⇒ 选尺码 + 填数量 ⇒
 * 本单条（已验收 N / 应到 M）＋【继续扫下一个】＋【完成验收】⇒ 入库 + 批次改「已到货」。
 *
 * ⚠️ **它是加法**：下面那条 `ARRIVAL_CONFIRM`（"按采购申请数全额验收"）**一个字没改**
 *    —— 那条既是既有的工作台验收链路，也是群话题对话核对那条链路的入口。
 * ⚠️ 「验收模式」落在**扫码页**：标签二维码内容就是 `/r/{recordId}`，
 *    这是唯一**不用换标签**的做法（校验扫码也必须走那一页）。
 * ⚠️ URL 只在这里写一次（渲染层 import 它，不复制字面量）。
 */
// ⭐⭐ 2026-10-14 晚 cut B（改前逐字 → 改后逐字 → 依据）：
//   改前逐字：`export const ARRIVAL_SCAN = { pagePath: '/s/accept', buttonLabel: '扫码验收' };`
//   改后逐字：**`pagePath` 那一行删掉**（常量本身保留 ——
//     `test/scanAcceptance.test.js` 钉着「`ARRIVAL_SCAN` 常量保留 ✓」，且它确实**没有活引用**：
//     工作台入口早已改成工作台内的 confirm 表单，见
//     `test/workbenchAcceptanceInPlace.test.js` AC-AW1/AW4 ✓）
//   依据：业务负责人逐字「**`/s/accept` 这条路要彻底拆掉**」⇒ 这条指向它的 URL 是死的 ✗。
export const ARRIVAL_SCAN = {
  buttonLabel: '扫码验收',
};

/**
 * ⭐ 2026-10-28：「交割单」卡片的落点 —— 独立预览页（业务负责人直接改稿用）。
 * ⚠️ URL 只在这里写一次；`features/orders/index.js` 读取它，不复制字面量。
 */
export const SALES_DELIVERY_PAGE = '/workbench/sales-delivery.html';
export const SALES_CONFIRM_PAGE = '/workbench/sales-confirm.html';

/**
 * 接口路径（**唯一来源**：渲染层不写死 URL）。
 *
 * ⚠️ 2026-10-29（旧订单列表前端退场）：本对象里原来那些动作接口（补收款 / 交付 / 补实收 / 补样品 /
 *    二次交付 / 续写重试 / 货品选择）**已删**——它们的旧 UI 和"无调用方"的后端路由一起退场；
 *    **业务服务层保留**（`SalesFollowupService` / `SecondDeliveryService` 等，独立页以后从服务层接）。
 */
export const ORDERS_API = {
  // 三卡入口的**首屏缓存**仍在读它（业务负责人点名保留"首屏缓存"）。
  orders: '/api/workbench/sales/orders',
  drafts: '/api/workbench/sales/drafts',
  // 售后独立页的写入口（这次只做页面前半段，写库下一步接）。
  afterSales: '/api/workbench/sales/after-sales',
  // 采购验收：读采购申请 + 按批次确认到货（既有路由）。
  purchaseRequests: '/api/workbench/purchase/requests',
  arrivalConfirm: '/api/workbench/purchase/arrivals/confirm',
};

/**
 * 页面上的一切固定文案（渲染层不写死句子）。
 *
 * ⭐ 2026-10-10（业务负责人真机反馈：「下面的这些文字解释就不用了」）：
 *    ⚠️ 五个**使用说明句**已整字段退场（`collectHint` / `deliveryHint` / `afterSalesHint` /
 *       `secondDeliveryHint` / `arrivalVerifyHint`）—— 每个动作的标题（`<summary>`）与
 *       字段标签本身就说清了"能做什么"，再写一句解释就是说明书。
 *    ⭐ **保留下来的都是"填表要用到的"**：动作标题 · 字段标签 · 下拉占位 · 空状态人话 ·
 *       校验提示（校验句在 `features/orders/index.js` 里，原样保留）。
 */
export const ORDERS_TEXTS = {
  // ── 销售草稿单 ─────────────────────────────────────────
  draftEmpty: '还没有保存的草稿',
  draftLoadFailed: '草稿读取失败，请稍后重试',
  draftOpen: '打开',
  draftDelete: '删除',
  draftDeleteConfirm: '删除这份草稿？',
  draftDeleted: '草稿已删除',
  draftDeleteFailed: '删除失败，请稍后重试',
  draftStepGoods: '货品页',
  draftStepPayment: '资金页',
  draftItems: '{count} 件',
  draftCurrentPair: '当前待提交 1 双',
  // ── 采购验收（工作台「验收」页在用）──────────────────────────────────────
  verifyArrival: '验收到货',
  arrivalVerifyTitle: '验收到货',
  // ⭐ 2026-11-09（业务负责人）：「实际金额」改叫「货款」
  arrivalAmount: '货款',
  arrivalSubmit: '确认到货并入库',
};

// ⭐⭐ 2026-10-14 晚：「老验收整块搬进工作台」的前端真源（配置先行 ✓ 不散写中文 ✗）
//   真源文档：docs/acceptance-into-workbench-full-2026-10-14.md（AC-AW10…AW17）
//   ⚠️ 接口/字段名必须与服务端 src/config/workbenchArrival.js 逐字一致 ✓
export const ARRIVAL_FULL_API = {
  detail: '/api/workbench/purchase/arrivals/detail',
  accept: '/api/workbench/purchase/arrivals/accept',
  // ⭐ 2026-11-12：验收单图片上传（原始二进制 POST，返回 file_token）
  acceptanceDoc: '/api/workbench/purchase/arrivals/acceptance-doc',
};
export const ARRIVAL_FULL_FIELDS = {
  batchNo: 'batchNo', actualAmount: 'actualAmount', lines: 'lines',
  // ⭐ 2026-11-10：按供应商拆卡后，明细/提交都要带供应商范围（同一批次可有多家分别验收）
  supplierRecordId: 'supplierRecordId',
  // ⭐ 2026-11-12：验收单 → 主表「对方单据」
  counterpartyDocuments: 'counterpartyDocuments',
  productRecordId: 'productRecordId', size: 'size', quantity: 'quantity',
  // 2026-11-18：本次验收每个编号选的样品尺码（{ productRecordId: size }）。
  sampleChoices: 'sampleChoices',
};
export const ARRIVAL_FULL_TEXTS = {
  detailTitle: '这一批的采购明细',
  detailEmpty: '这一批没有可验收的采购明细',
  detailFailed: '这一批的采购明细没读到，请稍后再试',
  // ⭐⭐ 2026-10-15（task-27 · 她逐字：「点进去之后才是对应的采购明细情况，然后**可以自行补充**这个
  //   货号下的其余尺码和数量」＋「**实际到多少就是到多少**」）：
  //   · 第一屏只列批次，**点开**才看明细 ⇒ `detailOpenHint` 是那个"点开"的提示；
  //   · 每个明细行一个**实际到货数量**输入（默认 = 申请数量）⇒ `actualQuantityLabel` / `declaredQuantityLabel`；
  //   · **没填**（清空）与**填 0** 是两件事 ✗：填 0 = 这一码没到（**不提交那一行** ✓）；
  //     没填 = 我们不猜 ⇒ 拦住 + `actualQuantityRequired` 那句人话 ✓。
  detailOpenHint: '点开看这一批的采购明细（可以改实际到货数量）',
  actualQuantityLabel: '实际到货数量',
  // ⭐ 2026-11-09（业务负责人）：明细在**同一批次号内按编号分组**；
  //   显示口径与采购页卡片标题一致 = 「货号 · 颜色」（颜色缺省只显示货号）。
  detailGroupLabel: '{itemNo} · {color}',
  detailGroupUnknown: '未编号',
  // 货号卡片右上角合计（业务负责人 2026-11-09：保留合计双数；不带「申请/报货」字样）
  detailGroupTotal: '{total} 双',
  // 2026-11-19：独立验收明细页（批次卡不再原地展开）。
  detailPageTitle: '验收明细',
  acceptanceTab: '验收区',
  previewTab: '预览区',
  acceptanceTabsLabel: '验收明细',
  checkedLabel: '已核对',
  previewMatch: '一致',
  previewShort: '未到货',
  previewExtra: '多到货',
  previewCustom: '自定义',
  previewExpected: '采购 {count}',
  previewActual: '实到 {count}',
  previewExtraCount: '多到 {count}',
  previewEmpty: '暂无验收明细',
  summaryExpected: '应到 {count} 双',
  summaryActual: '实到 {count} 双',
  summaryExtra: '多到 {count} 双',
  bottomArrival: '到货',
  addSize: '＋ 添加尺码',
  customSizeLabel: '尺码',
  customQuantityLabel: '数量',
  duplicateSize: '这个尺码已经存在，请直接修改原来那一行',
  customSizeInvalid: '请输入有效的正整数尺码',
  customSizeNotAllowed: '这个尺码不在可录范围内，请核对尺码管理',
  detailLoading: '正在读取验收明细…',
  detailLoadFailed: '验收明细没读到，请返回重试',
  batchMissing: '缺少批次号，请返回验收列表重新选择',
  detailSupplierFallback: '供应商',
  arrivalTotalUnit: '{count} 双',
  zeroMeansNotArrived: '没到的填 0',
  // ⭐ 2026-11-09（业务负责人）：货款必填（参考销售货品页的金额校验）
  amountRequired: '请先填「本次货款金额」（大于 0 的数字），再确认到货并入库',
  // ⭐ 2026-11-12（业务负责人）：验收单（拍照/选图上传）→ 主表「对方单据」
  acceptanceDocLabel: '验收单',
  acceptanceDocHint: '必填：可拍照或从相册选择，最多 5 张',
  acceptanceDocTooMany: '验收单最多上传 5 张，请删掉多余的再提交。',
  acceptanceDocInvalid: '验收单只支持图片，请重新拍照或选择图片。',
  acceptanceDocTooLarge: '单张验收单不能超过 10MB。',
  acceptanceDocUploadFailed: '验收单没上传成功，请稍后再试。',
  acceptanceDocRequired: '请先上传验收单（最多 5 张），再确认到货并入库',
  // ⚠️ 后端 accept 必回 redirect_url（submitToastUrl 唯一生成）；缺失 = 不该发生的事故，按失败报
  redirectMissing: '提交回执缺少跳转地址，请刷新工作台后再看；这次不要重复提交',
  actualQuantityRequired: '每个尺码都要填「实际到货数量」（没到的填 0），再点确认到货并入库',
  // 与**服务端**那一份同口径（`src/config/workbenchArrival.js` 的 `texts.sizeInvalid` ✓）
  sizeInvalid: '尺码要填数字，数量要大于 0',
  noArrivalLines: '这一批没有可提交的实际到货数量，请先点开批次、把实际到货数量填上',
  // 2026-11-18：本次入库没有库存 / 已有库存但没有样品时，弹窗选样品尺码。
  // 2026-12-03：选样品改为可选——可以只选一部分，也可以一个都不选；没选的货品本次全部门盒。
  sampleChoiceTitle: '这次入库哪些尺码做样品？',
  sampleChoiceBody: '可以只选一部分，也可以一个都不选；不选的货品本次全部按门盒入库。',
  sampleChoiceConfirm: '确认入库',
  sampleChoiceNoStock: '这个编号当前没有库存',
  sampleChoiceNoSample: '这个编号已有库存，但没有样品',
  sampleChoiceCancel: '返回修改数量',
  uploading: '正在上传验收单…',
  submitting: '正在确认到货…',
  accepted: '已确认到货',
  // 2026-11-18：异步受理成功后，卡片留在页面上也要明确“已点击/已提交”。
  arrivalSubmitted: '已提交，后台处理中…',
  arrivalSubmittedNote: '已提交，后台正在入库，请勿重复提交。',
  // ⚠️ 2026-10-15（她追加口径）：明细**挂不上批次** ⇒ **不进这一屏**（见 `groupPurchaseOrders` ✓）——
  //    所以这里**不需要**"这批没有批次号、无法验收"那句文案了 ✗（我上一版加过，她口径一改就作废 ✓）。
};
