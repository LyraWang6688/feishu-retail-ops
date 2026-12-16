/**
 * 采购页（供应 → 录单 → 采购）的前端配置 —— 文案 / 端点 / 默认值 / 尺码规则 / 刷新参数**只在这里**。
 *
 * 业务口径（2026-10-28 业务负责人确认，见 `docs/procurement-page-real-2026-10-28.md`；
 *   2026-11-17 更新：**预订不再自动填数量**，与现货 / 上新一致，默认全 0）：
 *   · 补货：近 3 天销售（销售明细，库存数量=0）；现货/预订都默认 0，按需手选；
 *   · 上新：最近 7 天新增货品（今天 + 往前 6 天）；卡片「货号 · 颜色」+「M月D日 HH:mm 新增 · 供应商」；普通码 / 特殊码默认都 0（需手动选）；
 *     顶部统计**只有「新增货品」**；不展示/不筛选货品状态；
 *   · 第三 tab：**待提交列表**（只读核对；采购页扫码仅定位，不进入扫码写链路）；
 *   · 提交：复用既有采购链路；成功后端返回**统一异步 toast 文案**（`config/submitToast.js` 唯一真源）。
 *
 * ⚠️ 渲染层不写死中文 / 数字 / 端点；颜色一律走 `styles/tokens.css` 的 token（本页 CSS 不写 hex/rgb）。
 */
export const PROCUREMENT_UI = Object.freeze({
  appId: 'procurement-app',
  endpoints: Object.freeze({
    replenish: '/api/workbench/procurement/replenish',
    newProducts: '/api/workbench/procurement/new-products',
    manualProduct: '/api/workbench/procurement/manual-product',
    submit: '/api/workbench/procurement/submit',
    submitted: '/api/workbench/procurement/submitted',
    modify: '/api/workbench/procurement/modify',
    // ⭐ 2026-12-03：已报货批次的整批删除（只删供应主表 + 采购明细）
    remove: '/api/workbench/procurement/delete',
    draft: '/api/workbench/procurement/draft',
  }),
  title: '采购',
  tabs: Object.freeze([
    Object.freeze({ id: 'suggested', label: '报货区' }),
    Object.freeze({ id: 'pending', label: '预览区' }),
  ]),
  texts: Object.freeze({
    loading: '正在读取…',
    loadFailed: '数据没读到，请稍后重试。',
    retry: '重新加载',
    categoryMissing: '这个货品的类别还没填（男鞋 / 女鞋），先补类别再采购。',
    submitting: '提交中…',
    submit: '提交',
    clearDraft: '清空',
    clearDraftConfirm: '清空本次已选采购？只会清空当前草稿，不会删除已提交的采购批次。',
    saveDraft: '保存草稿',
    draftSaving: '保存中…',
    draftSaved: '草稿已保存',
    draftSaveFailed: '草稿保存失败，请稍后重试。',
    draftUnsaved: '有未保存修改',
    draftSavedAt: '已保存 {time}',
    submitFailed: '提交没成功，请稍后重试。',
    refresh: '刷新',
    refreshing: '刷新中…',
    refreshed: '已更新到最新数据',
    noSelection: '还没有选要采购的货品。',
    rangeLabel: '筛选范围',
    todaySales: '今日销售',
    todayRange: '今天',
    authFailed: '工作台启动失败：',
    supplierLabel: '供应商',
    supplierUnassigned: '未标注',
    manualAdded: '扫码补报',
    addCustomSize: '＋ 添加尺码',
    stockCustomOnlyHint: '当前尺码有库存，不显示标准尺码；需要补货请添加自定义尺码。',
    customSizePlaceholder: '尺码',
    customSizeInvalid: '尺码要填正整数',
    customSizeDuplicate: '这个尺码已经存在',
    customSizeRemove: '删除这个尺码',
    customSizeModalTitle: '添加自定义尺码',
    customSizeSizeLabel: '尺码',
    customSizeQtyLabel: '数量',
    customSizeAddRow: '＋ 再添加一行',
    customSizeCancel: '取消',
    customSizeSave: '保存',
    customSizeRequired: '请填写尺码和数量',
    pendingEmpty: '还没有选要采购的货品。',
    unsubmittedTitle: '未提交草稿',
    draftStale: '当前筛选外',
    submittedTitle: '已报货',
    todayTitle: '今天',
    historyTitle: '历史',
    expand: '展开',
    collapse: '收起',
    detailLoading: '正在读取采购明细…',
    detailLoadFailed: '采购明细读取失败，请重试。',
    detailEmpty: '这一批没有可展示的报货明细。',
    loadMore: '加载更多',
    submittedAt: '提交时间',
    submittedSummary: '{products} 个货品 · {total} 双',
    modify: '修改',
    modifyEnabled: true,
    // ⭐ 2026-12-03：整批删除（只在「报货」状态的已报货卡上出现）
    deleteEnabled: true,
    deleteBatch: '删除',
    deleteBusy: '删除中…',
    deleteConfirm: '确定删除采购批次 {batchNo}？共 {total} 双，删除后不可恢复。',
    deleteDone: '已删除采购批次 {batchNo}',
    deleteFailed: '删除没成功，请稍后再试。',
    deleteModifyLocked: '正在修改这一批：先提交或清空修改，再删除。',
    modifyBanner: '正在修改 {batchNo}',
    modifySubmit: '提交修改',
    modifySubmitting: '提交修改中…',
    modifyFailed: '修改没成功，请稍后重试。',
    modifySuccess: '采购单已更新',
    modifyDraftConflict: '当前有未提交的采购草稿，请先提交或清空后再修改已提交批次。',
    modifySupplierLocked: '修改批次只能选择原供应商的货品。',
    pendingSupplier: '供应商',
    pendingTotal: '合计 {total} 双',
    pendingSizeLine: '{size} 码 × {quantity}',
    suggestedEmpty: '近 7 天没有需要补货或新增的货品。',
    searchPlaceholder: '搜索货号',
    searchLoading: '正在搜索货品…',
    searchEmpty: '没有匹配的货品。',
    scan: '扫码',
    scanning: '扫码中…',
    scanInvalid: '请扫货品标签二维码。',
    scanNotFound: '这个货品不在本次采购列表（近 7 天补货 / 上新）。',
    scanUnsupported: '这里不能扫码，请用飞书扫一扫。',
    scanFailed: '扫码没有成功，请再试一次。',
    scanCancelled: '已取消扫码。',
  }),
  range: Object.freeze({
    // 补货 / 上新统一近 7 天，包含销售、上新、验收未到货
    suggested: '近 {days} 天，包含销售、上新、验收未到货',
    days: 7,
    dayTemplate: '{month}月{day}日',
  }),
  // 数据刷新（业务负责人 2026-10-29）：「实时」= **打开页面时更新一次**；不要自动轮询。
  // 页面停留期间不自动刷（需要最新数据就点统计卡右侧「刷新」按钮）。
  refresh: Object.freeze({
    autoMs: 0,                 // 0 = 关掉自动刷新（默认关）
    visibilityRefreshMs: 0,    // 0 = 切回页面也不自动刷（默认关）
    manual: true,              // 保留手动「刷新」按钮
  }),
  card: Object.freeze({
    // 卡片标题只显示「货号 · 颜色」（记录 ID 只内部用，页面不展示）
    titleTemplate: '{itemNo} · {color}',
    titleFallback: '{number} · {color}',
    newSubtitle: '{date} {time} 新增 · {supplier}',
    newSubtitleNoSupplier: '{date} {time} 新增', // 供应商为空时不显示孤立的「·」（业务负责人 2026-10-29）
    replenishTotal: '需补{total}双',
    newNormalTotal: '普通码 {total} 双',
    specialSummary: '特殊码 · {count} 个（默认 0 双，点开选择）',
    stockStatusTemplate: '实时库存：{value}',
    inTransitTemplate: '在途：{value}',
    inTransitItem: '{size}码 {count}双',
    tags: Object.freeze({ spot: '现货', prepaid: '预订', notArrived: '未到货' }),
  }),
  // 兜底文案；正常由服务端 `product_action_labels` 下发（与扫码页共用同一份配置）。
  productActions: Object.freeze({
    adjustLabel: '库存调整',
    infoLabel: '信息完善',
  }),
  scan: Object.freeze({
    realm: 'procurement',
    highlightMs: 2500,
  }),
  units: Object.freeze({
    pair: '双',
    pickedLabel: '已选采购',
    pickedBreakdown: '补货 {replenish} · 上新 {newProducts}',
    estimatedCost: '预估金额：{amount}',
  }),
  a11y: Object.freeze({ qtyLabel: '{size}码采购数量' }),
  defaults: Object.freeze({ normalQuantity: 0, specialQuantity: 0, maxQuantity: 99 }),
  // 点击下一张货品卡片时只重排 DOM 的轻量反馈（2026-12-16）：真有卡片上移才响一次合成「咻」+ 位移动画。
  motion: Object.freeze({
    moveDurationMs: 180,
    moveEasing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    whoosh: Object.freeze({ fromHz: 400, toHz: 1500, durationMs: 150, gain: 0.08, wave: 'triangle' }),
  }),
  timezoneOffsetMinutes: 480,
  // 草稿：localStorage，key 必须带当前用户 open_id（同一浏览器换账号不串）
  // ⭐ 2026-11-17：上新默认从 1 改 0 ⇒ 旧草稿里全是自动填的 1，升 version 让旧草稿作废，
  // 刷新后按新默认 0 重新种子（不覆盖用户新选择的语义仍保留）。
  // ⭐ 2026-11-17 晚：预订也不自动填数量（全 0）⇒ 再升 version：v2 草稿里可能还带着
  // 自动填的预订数，作废后按新口径（全 0）重新种子。
  storage: Object.freeze({ prefix: 'procurement:draft:v1', version: 3 }),
  // 自动保存节奏：停止操作 1 秒后存；连续操作最多 5 秒必存一次；失败指数退避。
  autoSave: Object.freeze({ debounceMs: 1000, maxWaitMs: 5000, retryBaseMs: 2000, retryMaxMs: 30000 }),
  submitKey: Object.freeze({ prefix: 'procurement' }),
  panels: Object.freeze({ replenish: 'replenish', new: 'new' }),
});
