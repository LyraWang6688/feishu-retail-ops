/**
 * ⭐⭐ 工作台**四个业务领域 tab** 的**子页面清单** —— **配置先行：加减 / 改名 / 换链接只改这一个文件**。
 *
 * 业务负责人 **2026-10-09** 定的结构（逐字）：
 *   「我们就按照**四个 tab 页**来规划：**销售、采购、库存和货品**……
 *    Tab 页的顺序从左往右是：**销售、库存、采购和货品**」
 *   「在 4 个 tab 页里面，我们**都能扫同一个二维码**，但是**点击的按钮不同，触发的逻辑就不一样**」
 *
 * ⭐⭐ **2026-10-10（业务负责人看了真机之后）**：
 *   「我就以采购这个页为例吧，**这些东西你都不需要**。我不知道这是注释文字吗？**都需要删掉**。
 *    比如说采购这个 tab 页下面，我已经点到了采购，**直接出来报货、退货、到货就行**，
 *    **下面的这些文字解释就不用了**，你理解吗？」
 *   ⇒ 本文件里**所有"解释我怎么用"的文字全部退场**：
 *     领域描述行 · 子页描述 · 使用步骤 · 提示句 · 卡片副标题（`desc`）· 占位页长说明（`note`）。
 *     界面只留"**能点、能做的事**"：一级 tab 名 · 子 tab 名 · 卡片**标题 + 动作** ·
 *     功能按钮 · 内嵌的验收台 · 状态小标签（例：占位页那一个「待建设」）。
 *   ⚠️ 因此下面每条配置里**只有**：`id` / `label`（子 tab 短名）/ `kind` / 目标（链接或模板）/
 *     卡片标题 + 动作 / 状态标记；**没有一句是写给用户看的说明文**。
 *   ⭐ 验收标准（先写后做）见 `test/workbenchNoManualText.test.js`。
 *
 * ⭐⭐ **2026-10-10（业务负责人真机反馈）：「验收到货」必须是独立子页，不是同页锚点** ——
 *   「目前你的"验收到货"子卡片，**并不是我点击完之后跳转到新页面，而是一点完之后，
 *    它直接在同一个 tab 页里下面出现了。我们不应该是跳转吗？**」
 *   ⇒ 采购那一栏从"一页三卡 + 内嵌验收台"改成 **① 报货 ② 验收到货（独立子页）③ 退货**
 *     ＋ 两个占位页；报货 / 退货页上**只剩一张"去飞书表单"的卡**，
 *     验收 = **独立页**（`kind: 'orders'` / `mode: 'purchase'`，复用既有订单模块）。
 *
 * ── 她要的映射（本文件逐条落实，渲染层只负责画）─────────────────────────────
 *   | Tab  | 子页面（子 tab 短名逐字）                                                |
 *   | 销售 | ① 订单列表 ② 销售查询（直跳）③ 往来款（占位）                             |
 *   | 库存 | ① 手工调整 ② 库存流水                                                   |
 *   | 采购 | ① 订单列表（占位，原名「采购订单列表」）② 供应商往来款（占位）              |
 *   | 货品 | ① 货品上新（直跳）② 标签打印                                            |
 *   ⚠️ **2026-10-12 变更**（都是"**只删工作台入口**"，后端一条链路都没删）：
 *      · 销售不再有「销售建单」（录入统一走扫码页）；
 *      · 库存不再有「单款查询」（她用扫一扫）；
 *      · 采购不再有「验收到货」（扫码页已做）；「采购订单列表」**改名**成「订单列表」；
 *      · 「货品上新 / 配品」改成**点一次就到**（`directJump: true`）。
 *
 * ── 页面的 `kind`（渲染层按它挑实现，配置里**不写死 HTML**）─────────────────
 *   `entry`                —— 「输入编号 → 打开既有页面」的小入口（**只剩**标签打印「单个」）
 *   `orders`               —— 订单列表（复用既有 `features/orders`，`mode` 决定只看销售还是只看采购）
 *                            ⚠️ 2026-10-12 起工作台**不再挂** `mode: 'purchase'`（验收入口已删），
 *                            但这个 `kind` 与既有模块**保留**（`kind` 机制照旧，加回入口只需配置）
 *   `links`                —— 一组卡片（外链 / 跳到本 tab 里的另一个子页）
 *   `placeholder`          —— ⭐ **占位页**：只有一个小标记「待建设」
 *   `inventory-adjustment` —— 复用既有「库存手工调整」模块（内嵌，不再跳走）
 *
 * ⭐ `directJump: true` —— **点一次就到**：点这个子 tab 直接去它的外链，**不渲染中间卡片**
 *    （她 2026-10-12：「不需要让我再去点一下那个消息查询的卡片」）。目标 URL 从**现有配置**取：
 *    直跳页 → `jumpHref` 或恰好一张卡的 href。
 *    总开关 / AppLink(乙) / 一键回落 都在 `config/links.js`（`LINK_DIRECT_JUMP_ENABLED` 等）。
 *
 * ⚠️ **外链与 URL 一律只从 `config/links.js` 取**（本文件不复制字面量）。
 * ⚠️ `label` = 子 tab 上的短名（**页内不再重复写一遍** —— 那正是 2026-10-10 删掉的那一类）。
 */

// ⚠️ 2026-10-11（业务负责人批准）：采购的「报货 / 退货」两个子页**已隐藏**（那两个动作现在都在
//   扫码页各自的领域里）⇒ 本文件**不 import 任何采购飞书表单 URL**（它们写的「信息填写」表
//   已被业务负责人整表删除 ⇒ 是死链）。本文件里只留货品上新那一个表单外链。
//      已经没有任何地方再引用它们了）。
import { SUPPLIER_DIRECTORY_URL, LABEL_BATCH_FORM_URL, LABEL_GROUP_FORM_URL, EXPENSE_FORM_URL, SUPPLY_OVERVIEW_PAGE_URL, LIVE_ASSISTANT_OPEN_PATH } from './links.js';

export const DOMAIN_TABS = [
  // ── ① 销售 ────────────────────────────────────────────────────────────────
  {
    id: 'sales',
    label: '销售',
    pages: [
      {
        id: 'sales-entry',
        label: '录单',
        kind: 'scan-cards',
        // 2026-12-18：销售 tab 按 鞋类 → 配品 → 资金 三个分组容器排（用户确认）。
        //   只改入口分组/文案；所有 href / scanRealm / permission 原样复用。
        groups: [
          {
            id: 'sales-shoes',
            title: '鞋类',
            cards: [
              {
                icon: '👟',
                title: '首次销售',
                fullWidth: true,
                actions: [
                  { label: '扫描二维码', scanRealm: 'sales' },
                  { label: '输入货号', href: '/workbench/manual-entry.html?realm=sales' },
                ],
              },
              {
                icon: '🛠️',
                title: '售后',
                fullWidth: true,
                actions: [
                  { label: '扫描二维码', scanAfterSales: true },
                  { label: '输入货号', href: '/workbench/manual-entry.html?realm=afterSales' },
                ],
              },
              {
                ariaLabel: '鞋类操作',
                fullWidth: true,
                actions: [
                  { label: '钱货交割', href: '/workbench/sales-delivery.html' },
                  { label: '录单修改', href: '/workbench/sales-confirm.html' },
                  { label: '草稿箱', href: '/workbench/sales-drafts.html' },
                ],
              },
            ],
          },
          {
            id: 'sales-accessory',
            title: '配品',
            cards: [
              { icon: '🛒', title: '配品销售', href: '/workbench/accessory-sale.html', fullWidth: true },
            ],
          },
          {
            id: 'sales-funds',
            title: '资金',
            cards: [
              { icon: '💵', title: '每日现金', href: '/workbench/sales-daily-cash.html', permission: 'sales.dailyCash.read', fullWidth: true },
              { icon: '💸', title: '费用填写', href: EXPENSE_FORM_URL, fullWidth: true },
            ],
          },
        ],
      },
    ],
  },

  // ── ② 库存 ────────────────────────────────────────────────────────────────
  {
    id: 'inventory',
    label: '库存',
    pages: [
      {
        id: 'inventory-adjust',
        label: '库存调整',
        kind: 'inventory-adjustment',
      },
    ],
  },

  // ── ③ 供应（原采购）────────────────────────────────────────────────────────
  {
    id: 'purchase',
    label: '供应',
    pages: [
      {
        id: 'purchase-entry',
        label: '供应',
        kind: 'scan-cards',
        cards: [
          // 2026-12-10（业务负责人）：鞋类拆成 3 个按钮（采购 / 验收 / 退货），**一行三等分**
          //   —— 与「配置 → 货品资料」那张三按钮卡同形态：去掉 actionColumns 的 2 列网格即可。
          {
            icon: '👟',
            title: '鞋类',
            fullWidth: true,
            actions: [
              { label: '采购', href: '/workbench/procurement.html' },
              { label: '验收', href: '/workbench/purchase-acceptance.html' },
              { label: '退货', href: '/workbench/return.html' },
            ],
          },
          {
            icon: '🛒',
            title: '配品',
            fullWidth: true,
            actions: [
              { label: '采购', href: '/workbench/accessory-purchase.html' },
              { label: '验收', href: '/workbench/accessory-purchase-acceptance.html' },
            ],
          },
          // 2026-12-18：货款卡改名「货款支付」→ 站内交易流水页（供应商名字旁「付款」跳原飞书表单）；
          //   只对「结算人」展示（管理员也不看，与每日现金同口径）。
          //   顺序：鞋类 → 配品 → 货款支付。
          {
            icon: '💰',
            title: '货款支付',
            href: '/workbench/supplier-payment.html',
            fullWidth: true,
            permission: 'purchase.payment.read',
          },
        ],
      },
    ],
  },

  // ── ④ 配置（原「货品」）────────────────────────────────────────────────────
  {
    id: 'product',
    label: '配置',
    pages: [
      {
        id: 'product-new',
        label: '货品资料',
        // 2026-11-10（业务负责人）：原「货品上新」直跳表单改为货品资料页：
        //   货品上新（搜索后用户自行判断）/ 货品完善（按缺失信息动态分组）/
        //   同步样例图 / 配品配置（2026-11-19 起完整增删改查，写操作走异步任务）。
        kind: 'product-profile',
      },
      {
        id: 'product-labels',
        label: '标签打印',
        // 🔴 2026-11-09（业务负责人）：
        //   ① 「点「批量打印」进的是飞书表单链接，后续就只用这个了」⇒ 批量打印 = 飞书表单；
        //   ② 「**选择编号打印**那个页面也不需要了，可以直接删除，因为点击批量打印的时候，
        //      只选择一个就可以了」⇒ 单品打印的入口 / 页面 / 前端渲染 / 后端批量查询端点**全部删除**；
        //   ③ 2026-11-09 更早一句：「入口就保持这 3 个卡片，其余都删除」—— 现在「选择编号打印」
        //      也退了；2026-11-12 再加一层：一级「标签二维码 / 销售凭证」，标签二维码下才是扫码打印 · 批量打印。
        //   ⚠️ 旧的筛选批量页 / 编号选择器 / `targetTemplate` 都已物理删除，不再有表单入口。
        kind: 'label-print',
        // 2026-12-18：三个标签入口收进一张「标签二维码」卡（三个按钮）；销售凭证卡 = 纸质单据 / 电子单据两个按钮。
        // 标签主体由后端按「货品组非空 → group，打印货号非空 → product」决定。
        cards: [
          {
            id: 'label-qr', icon: '🏷️', title: '标签二维码',
            actions: [
              { id: 'label-scan', title: '扫码打印', href: '/workbench/label-print.html?scan=1' },
              { id: 'label-batch', title: '批量打印', href: LABEL_BATCH_FORM_URL },
              { id: 'label-group', title: '货品组打印', href: LABEL_GROUP_FORM_URL },
            ],
          },
          {
            id: 'sales-voucher', icon: '🧾', title: '销售凭证',
            actions: [
              { id: 'sales-voucher-paper', title: '纸质单据', href: '/workbench/sales-voucher.html?mode=paper' },
              { id: 'sales-voucher-electronic', title: '电子单据', href: '/workbench/sales-voucher.html?mode=electronic' },
            ],
          },
        ],
      },
      {
        id: 'product-personnel',
        label: '人员管理',
        kind: 'action-cards',
        cards: [
          { icon: '🕘', title: '考勤管理', action: 'staff-attendance' },
          { icon: '💰', title: '工资结算', action: 'salary-settlement' },
        ],
      },
      {
        id: 'product-notifications',
        label: '消息通知',
        // 2026-12-13 业务负责人：占位页改成站内通知（按人归属；超级管理员看全部）。
        kind: 'notifications',
      },
    ],
  },

  // ── ⑥ 分析（2026-12-04：原「创作」Tab 替换）────────────────────────────────
  {
    id: 'analysis',
    label: '分析',
    pages: [
      {
        id: 'analysis-home',
        label: '分析',
        kind: 'analysis-hub',
        cards: [
          // 2026-12-10（业务负责人）：第一张是「实时库存」（原库存分析里的库存现状搬出来）；
          //   「库存分析」改名「变动分析」（只剩库存变动 + 库存流水）。
          { id: 'inventory-status', icon: '📦', title: '实时库存', module: 'inventory-snapshot' },
          { id: 'sales-analysis', icon: '📊', title: '销售分析', module: 'sales-query' },
          { id: 'supplier-analysis', icon: '🚚', title: '供应分析', href: SUPPLY_OVERVIEW_PAGE_URL },
          { id: 'inventory-analysis', icon: '📈', title: '库存分析', module: 'inventory-ledger' },
          { id: 'customer-funds', icon: '💰', title: '客户往来', module: 'customer-funds' },
          { id: 'supplier-directory', icon: '📇', title: '供应商名录', href: SUPPLIER_DIRECTORY_URL },
        ],
      },
    ],
  },

  // ── ⑦ 营销（2026-12-29 业务负责人：「营销」与销售/供应/库存/分析/配置同级，位于分析与配置之间）─
  {
    id: 'marketing',
    label: '营销',
    pages: [
      {
        id: 'marketing-home',
        label: '营销',
        kind: 'links',
        cards: [
          { icon: '🎙️', title: '评论助手', href: LIVE_ASSISTANT_OPEN_PATH },
        ],
      },
    ],
  },
];

/** 按 id 取一个领域（认不出来时**明确抛错**，不静默给一个空 tab）。 */
export const domainById = (id) => {
  const domain = DOMAIN_TABS.find((item) => item.id === id);
  if (!domain) throw new Error(`config/domains.js 找不到领域：${id}`);
  return domain;
};
