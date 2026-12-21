'use strict';

/**
 * V1 表的「表 → 字段」映射（**唯一真源**）。
 *
 * 2026-12-09 从 v1BitableSchema.js **逐字搬出**（那个文件撞 800 行上限，见
 * docs/engineering-layering-and-file-size-2026-10-18.md）。搬运口径：
 *   · 条目**缩进保持原样（4 空格）**、内容一个字符没改 ⇒ 环境变量自检的解析器不用动；
 *   · getEnv / featureTableIdOf 跟着搬过来（只有这里用它们）；
 *   · v1BitableSchema.js 只 require 这一个对象，V1_BITABLE_SCHEMA.tables 的取值路径不变。
 */
const { readString } = require('./envValue');
const { PRODUCT_FEATURE_DIMENSIONS } = require('./productFeatures');
const getEnv = (key, fallback = '') => process.env[key] || fallback;
const featureTableIdOf = (cacheKey) => (PRODUCT_FEATURE_DIMENSIONS.find((item) => item.cacheKey === cacheKey) || {}).tableId || '';

const TABLES = {
    expenseLedger: { tableName: '费用流水', tableId: getEnv('FEISHU_V1_EXPENSE_LEDGER_TABLE_ID'), ...require('./expenseLedger').EXPENSE_LEDGER_TABLE },
    customerFunds: { tableName: '客户资金往来', tableId: getEnv('FEISHU_V1_CUSTOMER_FUNDS_TABLE_ID'), ...require('./customerFunds').CUSTOMER_FUNDS_TABLE },
    accessoryPurchaseDetail: { tableName: '配品采购明细', tableId: getEnv('FEISHU_V1_ACCESSORY_PURCHASE_DETAIL_TABLE_ID'), ...require('./accessoryPurchase').ACCESSORY_PURCHASE_TABLES.accessoryPurchaseDetail },
    product: {
      tableName: '货品信息',
      tableId: getEnv('FEISHU_V1_PRODUCT_TABLE_ID'),
      // ⭐ 2026-11-27：入库继承当季要读它（飞书公式，只读、不写）。
      readOnlyFields: Object.freeze({ season: Object.freeze({ name: '当季', type: 20, writable: false }), realtimeStockStatus: Object.freeze({ name: '实时库存状态', type: 20, uiType: 'Formula', writable: false }) }),
      // ⭐ 2026-11-14（业务负责人）：「记录链接用『货品信息填写』这个视图」——
      //   该视图无筛选/无排序（2026-11-14 核实），全部货品都在 ⇒ 记录链接统一带它。
      //   换视图 / 换租户时用 FEISHU_V1_PRODUCT_VIEW_ID 覆盖；设成**空串** ⇒ 链接不带 view。
      viewId: readString(process.env, 'FEISHU_V1_PRODUCT_VIEW_ID', 'vewcH6N1xI'),
      fields: {
        number: '编号',
        itemNo: '货号',
        newStaff: '上新员',
        color: '颜色',
        price: '单价',
        cost: '成本',
        status: '货品状态',
        // 软删除 / 下架标记：复选框；只有前端「下架」动作会写它。
        // 货品状态仍是公式（有货/无货），代码只读不写。
        delisted: '下架',
        supplier: '供应商',
        // ⭐ 2026-10-28（采购页「上新」）：业务负责人在「货品信息」的自动字段「上架日期」
        //   （type=1001 CreatedTime）—— **只读、只用于筛选「今天新增」**，代码一行都不写。
        //   ⚠️ 字段名必须与生产真表逐字一致（schema 闸门盯住）；它不在任何写入路径上。
        createdAt: '上架日期',
        // 「类别」是单选，选项就是 男（男鞋）/ 女（女鞋）两个字。
        // 货品建档由工作台「货品上新」表单完成（不再由代码建档）；这里只保留映射——
        // 默认成 A 会把女鞋写进男鞋，比空着更难发现。
        // ⚠️ 原先这个值是「到货拍图识别」从标签上认出来的；那条链路 2026-10-05 退场后
        // 由新的「对话到货」流程提供同样的字段。
        category: '类别',
        // 「信息是否齐备」是飞书里的公式：齐备时返回「齐备」，否则返回缺的字段名
        // （例如「成本」或「单价、成本、品类」）。销售确认卡片据此提示她补资料。
        //
        // ⚠️ 字段一旦改名，这里必须跟着改成新名，否则**静默读不到**、第三区永远不出现。
        // 这个字段曾叫「信息是否齐备」，2026-10-05 被改名为「缺失信息说明」，
        // 记录 API 返回的 fields 键和 schema 校验比较的都是**当前字段名**。
        // 那次改名正是被 deploy_build.sh 的 schema 校验拦下的（报「缺少 V1 字段」），
        // 所以改字段名以后一定要重跑一遍闸门。
        // ⭐ 2026-11-13 生产改名：「缺失信息说明」→「商品信息缺失」；同时新增「标签信息缺失」。
        //   两个都是公式字段（type 20），只读；代码不写。
        completeness: '商品信息缺失',
        tagCompleteness: '标签信息缺失',
        // 「样例图」是附件字段，不在齐备公式里，要单独判断"有没有图"。
        sampleImage: '样例图',
        // ⭐ 2026-11-10（业务负责人：「样例图写入到云盘…**只有新增**…**那个复选框勾选上**」）：
        //   「已同步云盘」= **复选框**（生产表里她早就加了这一列；2026-10-13 任务底稿
        //   `docs/task-sample-image-drive-sync-2026-10-13.md` 里 162 条手工打勾的就是它）。
        //   ⚠️ 本轮**只加这一行映射**（读=判幂等，写=同步成功后勾上）；别的字段一个不动。
        //   写入链路的唯一调用方：`services/sampleImageDriveService.js`。
        sampleImageSynced: '已同步云盘',
        // ⭐ 2026-10-08 业务负责人新建的列：**`标签二维码`（字段类型 = 附件）**。
        // 内容 = `https://hm.bamamei.online/r/{recordId}`（recordId 做 URL 编码），唯一真源在
        // `config/tagQrCode.js` 的 `scanUrl.recordIdTemplate`；这里**只加映射**。
        // ⚠️ 「代码能不能写这个附件列」已核实：附件字段可用 `file_token` 写
        //   （官方 FAQ「如何在多维表格中上传附件」＋ 本仓已在生产验证的
        //   `V1BitableGateway.uploadAttachment`，写「报货批次.单据」走的就是这条路）。
        // ⚠️ 本轮**只加这一行**，不动本表其余映射（schema 里还有别的链路在用）。
        tagQrCode: '标签二维码',
      },
    },
    // ⭐ 2026-11-17：「产品特点配置」三张标签字典表。
    //   它们原来只登记在 `config/configTables.js` + `config/productFeatures.js`，
    //   不在 schema ⇒ 启动预热按 tableKey 读时被判「Unknown V1 table」（每次重启 3 条 warn），
    //   而且 record_changed 的失效逻辑按 schema.tableId 匹配 ⇒ 直接改飞书里的标签不会失效缓存。
    //   登记进 schema 后：预热能读、变更能失效；tableId 仍可用环境变量覆盖。
    productAudience: {
      tableName: '主推人群标签',
      tableId: getEnv('FEISHU_V1_PRODUCT_AUDIENCE_TABLE_ID', featureTableIdOf('productAudience')),
      fields: { tag: '标签' },
    },
    productSellingPoint: {
      tableName: '核心卖点标签',
      tableId: getEnv('FEISHU_V1_PRODUCT_SELLING_POINT_TABLE_ID', featureTableIdOf('productSellingPoint')),
      fields: { tag: '标签' },
    },
    productScene: {
      tableName: '主推场景标签',
      tableId: getEnv('FEISHU_V1_PRODUCT_SCENE_TABLE_ID', featureTableIdOf('productScene')),
      fields: { tag: '标签' },
    },
    // 「颜色管理」：货品信息的「颜色」是**关联字段**，不是文本。
    // 给新品自动建档时必须按颜色名找到对应记录；颜色表里没有的颜色要先新建一条（并告知用户），否则新品建不了档。
    color: {
      tableName: '颜色管理',
      tableId: getEnv('FEISHU_V1_COLOR_TABLE_ID'),
      fields: { name: '颜色' },
    },
    // 「品类管理」：货品信息的「品类」也是关联字段。
    // 「类别」是它的适用类别（男=男鞋 / 女=女鞋），建档时可用作参考。
    category: {
      tableName: '品类管理',
      tableId: getEnv('FEISHU_V1_CATEGORY_TABLE_ID'),
      fields: { name: '品类', category: '类别' },
    },
    // 其他配品明细（腰带、鞋油、袜子、包等）：配品配置页 + 资金页赠品候选共用。
    // 表 ID 没有默认值：不同租户这张表不同。
    accessory: {
      tableName: '其他配品明细',
      tableId: getEnv('FEISHU_V1_ACCESSORY_TABLE_ID'),
      fields: {
        name: '名称',
        enteredBy: '录入员',
        price: '单价',
        cost: '成本',
        // 2026-11-11 新增复选框；2026-11-21 列改名「赠品」；资金页赠品候选只取 true。
        isGift: '赠品',
        // 2026-11-19：配品配置页新增的库存数量（Number）；可维护。
        stockQuantity: '库存数量',
        // 2026-11-19：样例图（附件）；配品配置页支持上传一张。
        sampleImage: '样例图',
        // 2026-11-19：配品样例图同步云盘完成标记（幂等 / 一眼看进度）。
        sampleImageSynced: '同步云盘',
      },
      readOnlyFields: Object.freeze({
        salesQuantity: Object.freeze({ name: '销售数量', type: 19, uiType: 'Lookup', writable: false }),
        createdAt: Object.freeze({ name: '创建时间', type: 1001, uiType: 'CreatedTime', writable: false }),
        updatedAt: Object.freeze({ name: '更新时间', type: 1002, uiType: 'ModifiedTime', writable: false }),
      }),
    },
    weather: { tableName: '天气记录', tableId: getEnv('FEISHU_V1_WEATHER_TABLE_ID'), fields: { date: '日期', max: '最高温', min: '最低温', mean: '平均温', precip: '降水量', weather: '天气', rainSnow: '是否雨雪', source: '数据来源' } }, // 2026-12-14：Open-Meteo 每日天气（抓取时间＝飞书自动创建时间，代码不写）
    giftRecord: { tableName: '赠品管理', tableId: getEnv('FEISHU_V1_GIFT_RECORD_TABLE_ID'), fields: { gift: '赠品', quantity: '数量', salesEntry: '关联销售' } }, // 2026-12-09：销售赠品逐件落库（赠品=配品记录、数量、关联销售=本单）；「销售日」飞书自动、「价值」公式 ⇒ 代码不写
    productGroup: { tableName: '货品组', tableId: getEnv('FEISHU_V1_PRODUCT_GROUP_TABLE_ID'), fields: { name: '货品组', products: '关联货品', price: '单价', color: '颜色', recordId: '记录ID' } },
    staff: { tableName: '花名册', tableId: getEnv('FEISHU_V1_STAFF_TABLE_ID'), fields: { name: '姓名', role: '角色', active: '在职', attendance: '是否考勤', dailyWage: '日薪' } }, staffRole: { tableName: '角色管理', tableId: getEnv('FEISHU_V1_STAFF_ROLE_TABLE_ID'), fields: { name: '角色', note: '权限说明' } }, attendance: { tableName: '考勤记录', tableId: getEnv('FEISHU_V1_ATTENDANCE_TABLE_ID'), fields: { date: '出勤日', staff: '姓名', staffUser: '考勤人', status: '打卡状态' } },
    salarySettlement: { tableName: '工资结算', tableId: getEnv('FEISHU_V1_SALARY_TABLE_ID'), fields: { settlementDate: '结算日', periodStart: '结算开始日', periodEnd: '结算结束日', grossAmount: '应发金额', nextPayDate: '下一个计薪日', staff: '姓名', deduction: '扣除金额', netAmount: '实发金额', deductionNote: '扣除说明' } },
    accessorySale: {
      tableName: '配品销售',
      tableId: getEnv('FEISHU_V1_ACCESSORY_SALE_TABLE_ID'),
      fields: { orderNo: '配品单号', item: '名称', quantity: '数量', amount: '金额', payment: '交易明细', operator: '录单人' },
      readOnlyFields: Object.freeze({ updatedAt: Object.freeze({ name: '更新时间', type: 1002, writable: false }) }),
    },
    behavior: {
      tableName: '行为管理',
      tableId: getEnv('FEISHU_V1_BEHAVIOR_TABLE_ID'),
      fields: {
        name: '行为名称',
        code: '行为编码',
        stockDirection: '库存方向',
        moneyDirection: '资金方向',
        enabled: '是否启用',
      },
    },
    sizeManagement: {
      tableName: '尺码管理',
      tableId: getEnv('FEISHU_V1_SIZE_TABLE_ID'),
      fields: { size: '尺码' },
    },
    // 团购券的售价 / 面值 / 平台结算款由运营在飞书里维护，代码不写死券种。
    // 刻意不放进 V1_SCHEMA_SCOPES：它是**可选**配置，未配置或读不到时券的说法会落到
    // "未配置结算金额，请补充"的追问上（不会写一个错的金额），不该把部署闸门拦下来。
    groupBuyVoucher: {
      tableName: '团购券管理',
      tableId: getEnv('FEISHU_V1_GROUP_BUY_VOUCHER_TABLE_ID'),
      fields: {
        name: '券名称',
        purchasePrice: '售价',
        faceValue: '面值',
        settlementAmount: '平台结算款',
        status: '销售状态',
        // 2026-11-09：券ID（文本）= 抖音商品 product_id/sku_id，券目录对账键。
        externalId: '券ID',
        // 2026-11-10 生产表新增「种类」（单选：代金券 / 团购券）；先建映射，等业务给写回规则。
        variety: '种类',
        // 2026-11-10：结算日按每张券自己的「结算周期」算（生产值纯数字 5，也兼容「核销日+5个自然日」）。
        settleRule: '结算周期',
        // 日期列：只比差异，代码不写时间字段；上架/下架日期由券目录比对使用。
        listedAt: '上架日期',
        delistedAt: '下架日期',
      },
    },
    paymentMethod: {
      // 2026-10-29 生产改名：收款方式管理 → 支付方式管理。
      // 2026-11-10 生产字段改名：收款方式 → 交易方式；新增「是否启用」。
      tableName: '支付方式管理',
      tableId: getEnv('FEISHU_V1_PAYMENT_METHOD_TABLE_ID'),
      fields: {
        name: '交易方式',
        // ⭐ 2026-10-16（她发截图定案）：这张表上有一列 **「团购券管理」（关联列）**，
        //    指向 `tables.groupBuyVoucher`（「团购券管理」那张券表）；
        //    **该列非空 ⇒ 这条收款方式是券** ⇒ 选中它时**金额可空** ✓（列空 ⇒ 照旧必填 ✓）
        //    ⚠️ 列名放在配置里（**不把中文写进逻辑** ✗）；列的确切名字 / 类型 / `property.table_id`
        //       必须由**服务器侧只读核生产真表**确认（见 `docs/payment-method-voucher-link-2026-10-16.md`）
        //       —— 本机没有生产凭证，**我没有核过生产** ✗（如实标注，不猜 ✓）
        voucher: '团购券管理',
        enabled: '是否启用',
        salesAmount: '销售额',
      },
    },
    supplier: {
      tableName: '供应商管理', tableId: getEnv('FEISHU_V1_SUPPLIER_TABLE_ID'),
      fields: {
        name: '供应商名称', accessorySupplier: '配品供应商',
        // 2026-12-16：采购页供应商 tab 按「供应商管理.库存」从大到小排
        stock: '库存',
      },
    },
    // 「往来款」的初始化余额（只读）。表名 / 列名按生产真表登记，代码只读。
    supplierBalanceInit: {
      tableName: '供应商货款初始化（使用中）',
      tableId: getEnv('FEISHU_V1_SUPPLIER_BALANCE_INIT_TABLE_ID'),
      fields: {
        supplierName: '供应商名',
        initialBalance: '期初余额',
      },
    },
    salesEntry: {
      tableName: '销售主表',
      // ⭐⭐ 2026-10-16（业务负责人逐字）：「我加了一个在**销售主表**里面加了一个**查找引用字段**。
      //   它是多维表格的**自动字段**，叫做「**金额核对**」，是为了**判断你的累计金额有没有填对**。」
      // 🔴 **只读登记**（**绝不放进下面的 `fields`** ✗）—— 依据（逐字证据）：
      //   本仓的"可写字段集"**就是** `fields` 的键名
      //   （`services/salesStatusWriter.js:16`：「允许写的语义键（= `v1BitableSchema.tables.salesEntry.fields` 里的键名）」）
      //   ⇒ 把 type **19**（ui `Lookup`，**只读** ✗）登记进 `fields` = **把它变成"可写"** ⇒ 写入会**报错** ✗
      readOnlyFields: Object.freeze({
        // 「金额核对」· 查找引用（自动字段）· 引用的对端表 = 「销售明细」（`tblxW5WMKDULyolA` · 回填字段「销售单号」）
        amountCheck: Object.freeze({
          name: '金额核对', type: 19, uiType: 'Lookup', writable: false,
        }),
        orderTotal: Object.freeze({ name: '总金额', type: 20, uiType: 'Formula', writable: false }),
        // 2026-11-18 销售查询：销售主表上的双向关联；只读，用于按主表 record_id 取明细/收款。
        salesDetails: Object.freeze({
          name: '销售明细', type: 21, uiType: 'DuplexLink', writable: false,
        }),
        paymentRecords: Object.freeze({
          name: '收款明细', type: 21, uiType: 'DuplexLink', writable: false,
        }),
      }),
      tableId: getEnv('FEISHU_V1_SALES_ENTRY_TABLE_ID'),
      fields: {
        orderNo: '销售单号',
        sender: '录单人',
        afterSalesBy: '售后人',
        // Automatic creation time: read-only fallback for workbench date filters.
        recordedAt: '录单日',
        // 四个状态维度：业务负责人 2026-10-06 在生产表新建，2026-10-06 晚又**把两个旧字段
        // 整个删掉**（「确认状态（旧）」「订单状态」——飞书删字段 = 删值，不可恢复）。
        // ⭐ 2026-10-18（业务负责人改表）：四个状态列（确认/销售/资金/库存）已从生产表删除，
        //   统一换成**一个**「写入状态」（单选：成功 / 失败 / 部分失败 / 未完成）。
        //   成功与否 = 三个双向关联字段（销售明细 / 收款明细 / 库存流水）有数据 + 前端字段全部落表；
        //   历史订单不回填（读取方兼容空值）。
        //   🔴 不要再把旧字段名加回来：生产表里已经没有那四列，闸门会当场报「缺少 V1 字段」。
        writeStatus: '写入状态',
        // 🔴 2026-10-18：业务负责人已从生产「销售主表」删除「交易类型」列 ——
        //   交易类型只保留在**销售明细**每一行上（一单多货时逐行不同）。
        // ⭐ 2026-10-08：**赠品的落点从「销售明细」搬到「销售主表」**（业务负责人口径，逐字）：
        //   「好的，**写入的落点放在销售主表里的赠品**，**销售明细没有赠品了**」
        //   她在生产表里新加了这一列（文本），并**把「销售明细.赠品」整列删掉**。
        // 语义：**一单一条** —— 多件各有赠品时按明细顺序用「、」连起来并去重；
        //       合并规则的字面量（分隔符 / 占位文案）在 `config/salesGift.js`（配置先行），
        //       写入与幂等比对在 `services/salesOrderService.js`。
        // 🔴 明细那一侧的 `gift` 映射**必须一起删**（见下面 salesDetail 段）：
        //   只删写入、留映射 → 那一列永远空着（而且闸门不报错，静默）；
        //   只删映射、留写入 → 写库时抛「未配置语义字段」。
        gift: '赠品说明',
        remark: '备注',
        // ⭐ 2026-10-08：**「售后次数」**（业务负责人在生产表**新建**的列，默认为 0）。
        //   她的口径（逐字）：「我增加了一个字段：**售后次数**，默认为 0。
        //   如果他来换一次鞋就是 1，来退一次鞋也是 1，就是根据**售后行为去叠加**这个数量」
        //
        // 语义：**一单一条**，每一次售后（退货 / 换货 / 赔货各算一次）执行成功后在**原单**上 +1。
        // ⚠️ 这是「原主表一字不动」那条口径的**唯一例外**（业务负责人 2026-10-08 明确要的）。
        // ⚠️ 写入点是 `services/afterSalesService.js` 的 `countAfterSales`：
        //    **幂等靠本地任务记录里的"改动前/改动后"两个值**（同一次售后重放只 +1，不会加到 2）。
        // ⚠️ 字段类型是**数字**（真表核对：她建的是数字列，默认 0），代码写字面数字、不写字符串。
        afterSalesCount: '售后次数',
        // ⭐ 2026-10-29（业务负责人新口径）：售后是衍生单 —— 不新建销售主表，只在这张**原单**上
        //   "丰富字段"：本列是**多选**（生产只读核对：multiple=true，选项 退货 / 换货 / 赔货），
        //   每次售后把这次的动作并进去（叠加，不是覆盖）。
        afterSalesType: '售后类型',
        // ⭐ 2026-10-16：**「总金额」**（业务负责人在生产「销售主表」**新增**的列）。
        //   她的原话（逐字）：「我在销售主表里面加了一个货币字段，叫做「总金额」。
        //   这个就是用来记录我们「一单多货」时需要判断的**累计金额**，也是**它的写入地方**。」
        //
        // 语义：**一单一条** —— = 该单**所有明细行「实收金额」之和**（累计金额）。
        //   ⚠️ 「实收金额」是**逐行**的（她 2026-10-16：「每一双都要填实收金额」）⇒
        //      总金额 = 那些逐行值的和（含券调整、含少付；**不改任何既有算法**，
        //      直接复用 `salesOrderService._confirm` 里那个**既有的** `totalCents`）。
        //   ⚠️ 「少付 ⇒ 自动记未收款」那条口径**不受影响**：差额仍 = `totalCents − paidCents`
        //      ⇒ 「总金额 − 收款合计 = 还差多少钱」自洽。
        //   🔴 **有行没填「实收金额」⇒ 一个字都不写**（留着空，**绝不写 0** ✗）——
        //      与既有 `no_known_total` 同一条口径（"累计不可知 ⇒ 不编"）。
        //
        // 写入点：`services/salesOrderService.js` 的 `_confirm` —— 与**赠品**那一次 PATCH
        //   **同一笔写库**（不新增请求）；群聊 / 扫码 / 工作台 / 一单多货走的都是它。
        // 改前逐字：这里**没有**这一个键（`fields` 里 `afterSalesCount` 之后直接是 10-09 那段注释）。
        // 改后逐字：下面这一行。
        // 依据：她 2026-10-16 那句（上）；字段名**逐字**「总金额」，一个字都不许改。
        //   ⚠️ 她给的只读核对（项目 SDK `appTableField.list`，生产表）：
        //      名字=「总金额」· type=2（数字）· property={"currency_code":"CNY","formatter":"0"}。
        //      本机**没有生产凭证**（AGENTS 第 8 条）⇒ 这一行**我核不到生产**，
        //      按 Lead 给的只读事实写映射；真表缺这一列时闸门会当场红（不静默）。
        // 2026-11-21：原「总金额」数字列改名「鞋类总额」（语义键仍 totalAmount）；总金额是只读公式 orderTotal。
        totalAmount: '鞋类总额',
        accessory: '配品',
        accessoryAmount: '配品总额',
        // 2026-12-18：销售主表「销售凭证」附件（彩色 digital 主题；同 80mm 纸质版式）
        salesVoucher: '销售凭证',
        // ─────────────────────────────────────────────────────────────────────
        // 🔴🔴 2026-10-09（**已拍板，已落地**）：**这 5 列她在生产表里删掉了，
        //    映射与写入点按老规矩【一起】删** —— 这里**刻意不再有**下面这 5 个映射：
        //      · 原话（`originalText`）· 解析状态（`parseStatus`）·
        //        解析结果摘要（`parseSummary`）· 失败原因（`failureReason`）·
        //        消息链接（`messageLink`）
        //
        // 【事实】服务器上只读核对（项目自己的 SDK 调 `appTableField.list`，一个字都没写）：
        //    真表**已经没有这 5 列**；全 Base 46 张表也搜不到这些名字。
        //    ⇒ 改动前的部署闸门 `pnpm run v1:schema-check:sales` **是红的**，报的正是这 5 个名字；
        //      而真去建单会 `FieldNameNotFound`（线上最近一条销售是 10-08，之后没建过单，
        //      所以这条断链还没在她面前暴露过）。
        //
        // 【口径】业务负责人 2026-10-09（逐字）：「当前这个状态下，现有的一些字段已经不太适配
        //    我们当前的决定了，也就是我们要用**扫码**」＋「**解析状态就是我们对于原话的解析**」
        //    ⇒ 这 5 列（原话 / 解析 / 失败原因 / 消息链接）是**语音+文字录入时代**的产物，
        //      **扫码时代不要了** ✓
        //
        // 【删了哪些写入点】（每一处都必须删，只删一个会留坑 —— 见下）：
        //    · `services/salesEntryService.createSalesEntryWithOrderNo` 建单：
        //      原话 + 解析状态（「解析中」）—— ⚠️ 2026-10-11 前这个方法在 `larkMvpService` 上，
        //      清群聊入口 C0 时实现整体搬进共享处理层（**写入点本身逐字未变**，只是换了文件）
        //    · `larkMvpService.processSalesTask` 解析收尾那一次 update：
        //      解析状态 + 解析结果摘要 + 失败原因（那一次 update 现在只剩「交易类型」）
        //    · `salesOrderService._confirm`：失败原因（收尾清空 / 失败回填，共 2 处）
        //    · `afterSalesService.ensureMaster` 新主表：原话 + 解析状态
        //    ⚠️ 只删写入、留映射 → 那一列永远空着（闸门不报错，**静默**）；
        //       只删映射、留写入 → 写库时抛「未配置语义字段」/ `FieldNameNotFound`。
        //
        // 【一处**必须一起删**的读取点】`afterSalesService.verifyMaster` 原来拿「原话」比对
        //    "这条主表是不是这次请求写的"：映射删掉后 `fields.originalText` 是 `undefined`
        //    ⇒ 判据**每次**都成立（`undefined !== 请求原话`）⇒ 售后重试**必抛**。
        //    所以那条判据随映射一起删（功能依赖，不是顺手清理）。
        //
        // 【保留下来的东西】：
        //    · `task.original_text`（**本地**任务记录里的她那句话）照旧写 —— 它不进业务表，
        //      解析要读它、`missing_fields` 的人话渲染要读它；
        //    · 售后请求里的 `originalText` 照旧进**幂等指纹**（`fingerprintOf`）——
        //      它只是"这次请求的身份"，也不再落表；
        //    · **「消息链接」的功能没死**：「9 点推送」里那句「查看原话」的深链读的是**本地**
        //      路由映射 `data/sales_group_threads`（`SalesGroupThreadLocator`），与业务表那一列无关；
        //      `SalesMessageLinkService` 仍在（它同时负责"这条话题 ↔ 这笔销售"的路由映射）。
        //    · ⚠️ `scripts/ws-selftest.mjs` / `scripts/e2e-*.mjs` 里还有几处**只读**这 5 列的地方
        //      （自测脚本打印"原话 / 失败原因"）—— 那些列没了 ⇒ 它们打印空字符串。
        //      **本次刻意没动它们**（不在"删映射 + 删写入"的范围内），已写进报告待办。
        // ─────────────────────────────────────────────────────────────────────
      },
    },
    salesDetail: {
      tableName: '销售明细',
      tableId: getEnv('FEISHU_V1_SALES_DETAIL_TABLE_ID'),
      fields: {
        detailId: '销售明细ID',
        product: '编号',
        // 🔴 2026-10-18：业务负责人已从生产「销售明细」删除「配品」列 ——
        //   配品改由**工作台 → 销售 → 配品**跳飞书表单 + 多维表格工作流处理，代码不再写。
        size: '尺码',
        // 🔴 「赠品」映射**已删除（2026-10-08）**：业务负责人在生产表里把这一列**整列删掉**了 ——
        //   赠品的落点搬到**销售主表**（见上面 `salesEntry.gift`，她逐字：
        //   「写入的落点放在销售主表里的赠品，销售明细没有赠品了」）。
        //   映射留着 = 写库时抛「未配置语义字段」（明细行一个字都写不进去）；
        //   而写入点也已同步删掉（"两个都要删，只删一个会留坑"）。
        //   ⚠️ `gift` 现在只属于销售主表；若要在明细上记赠品，是重新加一列 + 重新加映射，不是把这一行加回来。
        soldAt: '销售日',
        // ⭐ 2026-12-03：交付日 = 货交到客户手上的时刻（人工 DateTime；写入点见 docs/sales-delivered-at-2026-12-03.md）
        deliveredAt: '交付日',
        salesEntry: '销售单号',
        fulfillmentStatus: '履约状态',
        actualAmount: '实收金额',
        // ⭐ 2026-10-28：业务负责人在「销售明细」新增的公式列「库存数量」。
        //   只读，用于采购页「补货」筛选：库存数量 = 0 的尺码才进入补货。
        //   ⚠️ 公式列不写，只读；名字必须与生产真表逐字一致（schema 闸门盯住）。
        stockQuantity: '库存数量',
        // Formula field (unit list price), never written by the backend.
        listUnitPrice: '销售单价',
        // 「交易类型」（单选关联「行为管理」，2026-10-05 新增）是给退换货链路预留的：
        // 明细行要能自己说明"这一行是卖出去的还是退回来的"。本次只建立映射、不实现逻辑，
        // 提前落映射是为了让 schema 闸门从今天起就盯住这个名字——名字漂移要当场失败，
        // 而不是等退换货上线时才在写入时静默 FieldNameNotFound。
        tradeType: '交易类型',
        // 2026-11-23：生产已删除「采购明细」双向关联；不再回填、不再作为筛选条件。⭐ 货品身份优先读公式列 recordID（= 编号关联货品的 record_id）。
        recordId: 'recordID',
      },
      // 2026-11-18 销售查询：只读 lookup（品类/类别），**不进 fields 可写集**。
      readOnlyFields: Object.freeze({
        categoryName: Object.freeze({ name: '品类', type: 19, uiType: 'Lookup', writable: false }),
        categoryType: Object.freeze({ name: '类别', type: 19, uiType: 'Lookup', writable: false }),
      }),
    },
    paymentRecord: {
      // 2026-10-29 生产表改名：收款明细 → S交易明细（table_id 不变）；字段同步改名。
      tableName: 'S交易明细',
      tableId: getEnv('FEISHU_V1_PAYMENT_RECORD_TABLE_ID'),
      fields: {
        salesEntry: '关联销售单',
        // 2026-10-29 生产改名：原「收款方式」→「支付方式」（字段本身不变，
        // 仍是单选关联「支付方式管理」）。schema 没跟上就会用飞书里已不存在的字段名写入，
        // 收款记录静默失败——正是 deploy_build.sh 的 schema 闸门拦住的那次。
        method: '支付方式',
        // 「收支方向」（单选：收入 / 退回，2026-10-05 新增；原「交易方向」）同样为退换货链路预留：
        // 本次只建立映射、不实现逻辑，理由同上。
        tradeDirection: '收支方向',
        amount: '交易金额',
        status: '钱款状态',
        // 2026-10-29 生产改名：原「收款明细ID」→「交易明细ID」。
        //    只读核过生产真表：这一列是 **type=1 Text**（不是自动编号）⇒ 由代码写。
        //    生成规则与"占位行也占号"的理由见 `services/salesRecordIds.js`。
        receiptId: '交易明细ID',
        // 2026-10-29 生产改名：原「收款日」→「收付日」；类型仍是 type=5 DateTime（人工日期列）。
        //    ⇒ 它仍然是**全仓唯一允许代码写的时间列**（AGENTS《时间字段》那条口径不变：
        //      只有"她点确认那一刻"是程序知道的）。写入值仍是 epoch 毫秒。
        receivedAt: '收付日',
        // ⭐ 2026-10-08：9 点推送【现货待收】那块的时间窗按**收款明细的创建时间**算
        //   （业务负责人的口径：「抖音团购券是从收款明细里的**创建时间**开始算」，
        //    同一条口径也适用于这块的 7 天窗；见 `config/pendingPushCandidates`）。
        //   ⚠️ 它是飞书**自动**字段（type 1001）⇒ **代码只读、一行都不写**。
        //   ⚠️ 建映射的另一个理由：9 点推送按它筛，名字漂移要让**部署闸门**当场报红，
        //      而不是静默筛出空块（那正是"最难查的一类"）。
        createdAt: '创建时间',
        // 🔴 2026-11-09：生产「S交易明细」已删除「交易类型」列（只读核过真表）
        //   ⇒ 映射同步删除；闸门会当场拦「缺少 V1 字段」。
      },
      // 2026-11-18 销售查询：待结算券没有收付日时，按创建时间归属查询区间（只读，
      // 不写自动时间列）；用独立语义键，避免被「createdAt = 可写时间列」的哨兵误伤。
      readOnlyFields: Object.freeze({
        createdTime: Object.freeze({ name: '创建时间', type: 1001, uiType: 'CreatedTime', writable: false }),
      }),
    },
    afterSalesLedger: { tableName: '售后流水', tableId: getEnv('FEISHU_V1_AFTER_SALES_LEDGER_TABLE_ID'), ...require('./afterSalesLedgerTable').AFTER_SALES_LEDGER_TABLE },
    // ⛔ 「客户往来货款」整段已删除（2026-10-08）。
    // 事实：业务负责人把这张表**整表删掉了** —— 2026-10-08 只读核对生产 Base 的 46 张表，
    //       `tblm86T60yAHD6pR` 不存在、也没有任何同名表（其余 17 张契约表名字与 id 全部一致）。
    //       ⇒ 部署闸门 `v1:schema-check:all` 当时报 `读取“客户往来货款”字段失败: TableIdNotFound (1254041)`。
    //
    // 处置：契约照着**真表现状**删掉这一段（她 2026-10-08 的指令：「更新 schema 到我目前这个生产表的状态」）；
    //       依赖它的 `services/afterSalesService.assertPrepaidAvailable`（原 settlePrepaid）随之**下线**：
    //       `settlement=prepaid`（"钱留在我们这里"，即「已留存」）现在会在**任何写入之前大声失败**，
    //       而不是抛一句看不懂的 `Unknown V1 table`，更不会静默改成写「收款明细」（那是记错账）。
    //
    // 🔧 接回来时要做三件事（等她说清「已留存」落在哪张表 / 哪些列）：
    //   ① 这一节按新表重建映射（变动类型 / 应收变化 / 来源单号 / 幂等键…）；
    //   ② `v1SchemaScopes` 的 sales 范围 + V1_IDEMPOTENCY_KEY_TABLES.sales 各加一条；
    //   ③ `afterSalesService` 恢复 settlePrepaid（`git log` 里这一版的实现可直接取用）。
    //
    // 历史（写给人看）：这张表原先是退换货 `settlement=prepaid` 的唯一落点，
    //   自带幂等键字段「业务事件ID」= `after_sales:<原主表id>:<action>:<原明细批次哈希>`；
    //   2026-10-06 她删过它的「发生时间」列；2026-10-08 整表删除。
    // ⛔ 「信息填写」（语义键 `purchaseReport`，tableId `tblo0ffzFt7vyQw2`）**整段已删除（2026-10-09）**。
    //
    // 事实（只读核对生产真表）：业务负责人把这张表**整个从 Base 删掉了** ——
    //   `appTableField.list` 直接回 `TableIdNotFound (Code: 1254041)`，生产 46 张表里
    //   既没有「信息填写」这个名字，也没有任何一张表能顶上它。
    // 她的口径（2026-10-09）：**「自然语言 ＋ AI 录入」整套退场** ——
    //   《信息填写》就是"供应商用文字报单 → AI 解析"那条 ⇒ **这条入口退场**。
    //
    // ⇒ 同步删掉的不只是这一段映射，而是**整条入口**（"映射 + 读写点一起删"）：
    //   · `routes/larkEvents.js` 的 `purchaseIntake` 分派（原先唯一的采购表变更入口）；
    //   · `PurchaseWebhookService` 的报单/退货解析链路（accept / acceptMany / process /
    //     runReportBatch / runReturnBatch / processSupplierReport / processSupplierReturn …）；
    //   · `purchaseQuantityPolicy`（「数量说明」解析）与 `doubaoService.parsePurchaseReportText`；
    //   · `config/reportBatchWindow` / `config/reportReadRetry` / `config/purchaseReturnBatchWindow`；
    //   · 关联键 `purchase_report_record_id`（已无来源 ⇒ 白名单键一起删）；
    //   · `purchaseBatchNoGenerator` 的"两张表求并集"改成只数「报货批次」。
    //
    // ⭐ **必须保留**的是「**生成采购申请**」这一段（`publishPurchaseRequest` →
    //   `confirmPurchaseRequest`）：它写的是**「报货批次」＋「报货信息」**两张表，
    //   全仓**没有**任何 `purchaseReport` 读写 —— 扫码补货报单与工作台都还在用它。
    //   ⚠️ 采购领域现在的三张表：报货批次（`purchaseOrderBatch`）· 报货信息
    //   （`purchaseRequest`，采购申请/退货明细的落点，**保留**）· P交易明细（`paymentTransaction`）。
    // ⭐⭐ 「P交易明细」（原名「付款明细」，业务负责人 2026-10-09 在生产 Base 新建，`tblWaafeodl2oILI`）。
    //
    // 只读核对到的事实（服务器上走项目自己的只读接口 `appTable.list` / `appTableField.list`）：
    //   · 它现在**只有 1 列**，而且是主字段「文本」（`type=1`）—— **一个业务列都还没有**；
    //   · 2026-11-20：验收/退货改为写 P交易明细（只写交易明细ID + 报货批次号）。
    // ⇒ 本次**只登记这张表**（表名 + table_id），**不建任何字段映射、不接任何写入点**：
    //   列还没定，此刻编一个映射，只会让她下一次改列名时踩空（"写库抛未配置语义字段"那一类坑）。
    // ⭐ 2026-10-17（业务负责人指令）**已进 `V1_SCHEMA_SCOPES.sales`** ——
    //   改前逐字：「刻意不放进 `v1SchemaScopes`（与 `groupBuyVoucher` 同一处置：可选项不拦部署）」
    //   改后逐字：进 sales 闸门，但 `fields` 仍为 `{}` ⇒ **只验"这张表在不在"**，不验列 ✓
    //   依据 = 她 2026-10-17 逐字：「把 2、3、17 加进 sales 闸门范围」。
    //   等她定了列 ⇒ ① 在这里补 `fields`；② 把新列接进对应链路（判断要不要写入点）。
    // ⚠️ table_id 走环境变量（`FEISHU_V1_PAYMENT_TRANSACTION_TABLE_ID`）。
    // ⭐ 2026-11-20：P发生明细已删除，验收/退货统一写「P交易明细」。
    paymentTransaction: {
      tableName: 'P交易明细',
      tableId: getEnv('FEISHU_V1_PAYMENT_TRANSACTION_TABLE_ID'),
      fields: {
        transactionDetailId: '交易明细ID',
        batchNo: '报货批次号',
      },
    },
    // ⚠️ 表名沿革：「采购申请」→（2026-10-05）「单据信息」→（2026-10-07）「具体信息」
    //   →（同日深夜）**「报货信息」**（业务负责人当天的第三次改名，她只改名字、tableId 不变）。
    // 定位不变：**给供应商开图片的依据**的明细表
    //（采购申请 / 采购退货的**明细行**都写在这张表里）。
    // ⚠️ 只改 tableName：闸门与链路都按 tableId 走，改名不影响它们；
    //    语义键 `purchaseRequest` 也**刻意不动**（它指的是"报货信息/采购申请"这件事，不是表名）。
    purchaseRequest: {
      // ⚠️ 2026-10-12 她**第四次改名**：「报货信息」→「**采购明细**」（tableId 不变，
      //    只读核过生产真表：`tbli1ygPtss5CWCH` 现在的名字就是「采购明细」）。
      //    改名闸门拦不住（闸门按 tableId 校验字段名、不校验表名）⇒ 这里必须自己同步。
      tableName: '鞋类采购明细',
      tableId: getEnv('FEISHU_V1_PURCHASE_REQUEST_TABLE_ID'),
      fields: {
        // 2026-11-21：生产已删除「发生行为」；明细不承载行为语义（行为在供应主表）。
        // 字段名「报货批次号」刻意不改：schema / 闸门按列名核。
        batchNo: '报货批次号', product: '编号', size: '尺码', quantity: '报货数量',
        // ⚠️ 「到货状态」(arrivalStatus) 与「采购申请单」(attachment) 两行映射**已删除**：
        // 业务负责人 2026-10-07 把这两列从生产表**删掉了**（到货状态改挂「报货批次」，
        // 附件改回填「报货批次.单据」）。删映射是两件事的**一半**，另一半是删写入点
        //（`writeSupplierImageAttachment` 的附件更新、`purchaseQueryService` 的到货状态读取、
        // `routes/purchaseQuery.js` 的筛选）——只删一半的话：
        //   · 只删写入、留映射 → 那一列永远空着（而且闸门不报错，静默）；
        //   · 只删映射、留写入 → 写库时抛「未配置语义字段」。
        // 幂等键必须落成真实文本列：本地任务记录丢失时，只能靠远端这个值
        // 判断「这条采购申请是不是已经写过」，否则重试会写出第二笔采购事实。
        idempotencyKey: '幂等键',
        // ⚠️ 2026-10-12 只读核过生产真表：这一列**已从「明细ID」改名为「采购明细ID」**
        //    （同一次改名里，`tableId` / 语义键 / 其余字段一个都没动）。
        //    🔴 顺带核到的**类型变化**：它现在是 **type=1 Text（人工文本）**，
        //       **不再是**飞书自动编号（1005）—— 所以"写入顺序 = 编号顺序、用它挑最早那条"
        //       那个旧说法**已经不能成立了**（那段按自动编号取最早行的老逻辑，核过代码里
        //       **已经没有任何读取点**：全仓只有这一处映射）。
        //    保留映射（只改名）：语义键 `detailId` 不变，将来要按这一列定位仍然找得到；
        //    代码目前**不读也不写**它。
        detailId: '采购明细ID',
        // ⭐ 2026-10-18（业务负责人）：供应商现在是「采购明细」里的**自动字段（公式）**；
        //   只读（type=20 Formula）—— 代码只读、不写，用于 9 点采购推送的供应商行。
        supplier: '供应商',
      },
      // 2026-11-21：生产新增库存流水 Lookup（按报货批次号 + 库存键）；只读，补货算「数量 - 已入库数量」。
      // 2026-12-05 真表已改名「入库数量」；schema 不跟真表走 ⇒ fieldNames 裁剪 FieldNameNotFound（补货 502）。
      readOnlyFields: Object.freeze({
        arrivedQuantity: Object.freeze({ name: '入库数量', type: 19, uiType: 'Lookup', writable: false }),
        // ⚠️ 2026-12-07（业务负责人确认）：原登记 salesDetails「销售明细」已删 —— 真表无此列、也无消费点；
        //    留着只会在将来裁剪列时变成 FieldNameNotFound（补货 502，同 2026-12-05 改名那次）。
      }),
    },
    // ⚠️ 这里原先有 `purchaseArrival`（表名「到货验收」，原「采购到货」，
    //    tableId `tblvLOXKESNTbZ7v`）——**整段已删除（2026-10-07 晚）**。
    //    业务负责人的口径（逐字）：
    //      「我们到货验收数据表需要写入的点**变到了报货批次里面**……
    //        也就是说，我们要把原来到货信息数据表里的落点改写到报货批次里面」
    //    她在生产 Base 里**把这张表整个删掉了**（Base 里已没有任何名字含「到货」/「验收」的表，
    //    `tblvLOXKESNTbZ7v` 不再存在）。映射留着会有两个后果，**两个都躲不掉**：
    //      · 部署闸门 `v1:schema-check:*` 按 tableId 去问这张表 → 表都没了，直接判红；
    //      · 代码里任何一次 create/update 都会打到不存在的表。
    //    ⇒ 落点搬到「报货批次」那一行（见下面的 `purchaseOrderBatch` 与
    //      `services/purchaseOrderBatchService.js`）；「到货文字说明（该列已从真表退场）」「确认状态」两个语义键随之下移。
    //    ⚠️ 另外两条**不许**跟着搬过来：
    //      · 「到货日」= 飞书**更新时间**（自动字段，type 1002）；
    //        ⚠️ 2026-10-07 深夜她把这一列**从「更新时间」改名为「到货日」**——
    //           类型没变、还是自动字段 ⇒ **仍然不建映射、不写**（旧名/新名各表都不映射）。
    //      · 「验收人」= 飞书**创建人**（自动字段，type 1003）。
    //      两者都是飞书自动字段 ⇒ **代码不许写、也不建映射**（口径：时间字段一律交给飞书；
    //      创建人同理不由代码写）。将来只读需要时再加，加的时候也要认清"它是自动的"。
    //    ⚠️ 历史沿革（写给人看）：「采购到货」→（2026-10-07）「到货验收」→（同日稍晚）**删除**。
    // 「报货批次」：业务负责人 2026-10-07 明确它现在的定位 ——
    //   「**采购批次这个数据表主要控制的是该批次的到货情况**」。
    // 生产真表当天从 4 列变成 7 列（新增「到货状态」「单据」「采购行为」），这里同步加映射。
    // 🔄 **2026-10-12 「采购行为」口径反转**（业务负责人原话（逐字）：
    //    「**采购主表里面的采购行为确实是需要的，因为一个是报货，一个是退货**」）：
    //    ⇒ **建主表行时写它**（值 = 行为记录 id；报货 = 采购申请那一档、退货 = 采购退货那一档），
    //      语义键 `behavior` 因此**必须映射**（不映射就写不了：写入时抛「未配置语义字段」）。
    //    ⚠️ **「采购明细.采购行为」是这一列按「报货批次号」关联的 Lookup（只读）**
    //      ⇒ 明细侧**一律不写**（2026-10-12 热修已撤两处），明细的值由主表**带出来**。
    //    （旧的"不用管"是她 2026-10-07 说的，**已作废**。）
    purchaseOrderBatch: {
      // ⚠️ 2026-10-12 她同样把这张表改了名：「报货批次」→「**采购主表**」
      //    （只读核过生产真表：`tblwezby9wRea9qi` 现在的名字就是「采购主表」，tableId 不变）。
      //    ⚠️ 注意与**字段**「报货批次号」区分：那个字段名**没变**（值域照旧 `CGD-…`）。
      //    ⛔ 字段名**不许**改成「采购单号」（业务负责人 2026-10-12 定的）：
      //      闸门与 schema 按**列名**核（改了闸门直接判红），而且界面上会与她 Base 的列名对不上
      //      ⇒ 留待她**连列名一起改**时再同步。
      tableName: '供应主表',
      // Current V1 tenant default; forks can override it with the environment variable.
      tableId: getEnv('FEISHU_V1_PURCHASE_ORDER_BATCH_TABLE_ID'),
      fields: {
        batchNo: '报货批次号',
        // ⭐ 2026-10-12：「采购行为」（SingleLink → 行为管理）—— **建主表行时写**
        //   （报货 = 采购申请那一档；退货 = 采购退货那一档）。见上面那段口径反转说明。
        // ⭐⭐ 2026-10-17（业务负责人逐字）：「采购主表里面的采购行为，目前字段名称改为了发生行为」
        //   ⇒ 生产真表已改名（只读核过：字段名 = 「发生行为」）⇒ 映射跟真表走，旧名 = 部署闸门判红。
        behavior: '发生行为',
        reportedBy: '录单人', // 2026-12-06：原「报货人」改名；语义键仍叫 reportedBy
        acceptedBy: '验收人',
        // ⭐ 2026-10-07 深夜：业务负责人在生产表把这一列**改名**了 ——
        //   「创建时间」→ **「报货日」**（类型没变：仍是创建时间 `type=1001`，飞书自动字段）。
        //   语义键 `createdAt` 保持不变，只换物理列名；旧名留着 = 部署闸门判红
        //  （`“报货批次”缺少 V1 字段: 创建时间`）。
        //   ⚠️ 自动字段 ⇒ **代码一行都不写**：这个映射的用途只有一个 —— 让闸门盯住这个名字。
        createdAt: '报货日',
        idempotencyKey: '幂等键',
        // 2026-11-20：生产「到货状态」字段已删除；验收成功改写「发生行为 = 入库」并写到货日。
        arrivalDate: '出入库日', inventoryLedger: '库存流水', // 2026-12-07 业务负责人改名：到货日→出入库日、入库流水→库存流水（退货也要写）
        // 「我方单据」：**附件字段**，出图之后把采购申请单 / 采购退货单的 PNG 回填到这里。
        // ⚠️ 2026-11-13 生产真表把原「单据」改名成「我方单据」，并新增「对方单据」。
        //    语义键 `document` 保持不变 ⇒ 所有出图回填代码不用改，只换物理列名。
        // ⚠️ 类型以**真表字段元数据**为准：必须是 Attachment（type 17）。
        //    若不是附件（文本 / 关联 / 公式），写回会失败 —— 那种情况**停下来报告**，
        //    不要改写成别的写库方式。
        document: '我方单据',
        // 2026-11-19：从「供应主表」直接拿本批采购明细记录 id（双向关联，只读）。
        details: '采购明细',
        // 「对方单据」：验收环节拍照/选图上传的验收单附件（2026-11-12 最新口径）。
        //    · 只有「验收上传」链路写它（`purchaseOrderBatchService.appendCounterpartyDocuments`）；
        //    · 不要映射成 document，否则出图回填会写错列。
        counterpartyDocument: '对方单据',
        // 2026-11-18：供应单据自动同步成功后由后端勾选；Checkbox，可写。
        documentSync: '单据同步',
        // ⭐ 2026-11-10（业务负责人重新加回）：采购主表「供应商」= **Lookup（type 19，只读）**，
        //   自动带出这一批采购明细里的供应商名称（多供应商时以逗号分隔）。
        //   ⇒ 只读：映射只用于**读**（判断"这一批有哪些供应商"）；代码不许写它。
        supplier: '供应商',
        // 2026-11-19：生产「供应主表」已没有「已到货供应商」；验收改为单批次直接已到货。
        // 🔴 2026-10-18（业务负责人）：采购主表的「供应商」列曾删除 ——
        //   2026-11-10 她重新加回（见上：Lookup 只读）；旧注释保留作历史沿革。
        // ⛔ 「到货文字说明（该列已从真表退场）」(`acceptanceText`) 与「确认状态」(`confirmStatus`) 两行映射
        //    **已删除（2026-10-09）**。「到货验收」表被删之后它们曾搬到这张表上
        //    （2026-10-07 晚），但 2026-10-09 只读核对生产真表：**这两列也没有了**
        //        「实际数量」「发生金额」；`markConfirmed`（写确认状态）**整个删除**；
        //        `config/purchaseAcceptance.js` 与它的单选取值契约一起退场；
        //      · 2026-11-20：`purchaseQueryService` 不再兼容「到货状态」，
        //        验收判断直接读「发生行为」= `PURCHASE_IN`。
        //    ⭐ **保留**：「实际数量」＋「货单金额」＋「差异分析」＋「到货日」——
        //      验收成功由 `markArrived` 写发生行为/到货日，`writeAcceptance` 写数量和差异。
        //    ⚠️ **到货日 / 验收人不在这个映射里**：它们在真表上是**自动字段**
        //      （到货日=更新时间 type 1002、验收人=创建人 type 1003），代码不读不写。
        // ⭐ 2026-10-08：9 点推送【采购】那行的文字要带**录入数量**
        //   （业务负责人的补充口径，逐字：「**采购数量用「录入数量」**」；
        //    同日的只读实测也确认了「报货批次」上有这一列）。
        //   ⚠️ 只**读**、不写：代码里没有任何写入点（这一列是她在表上维护的）。
        //   ⚠️ 名字漂移由闸门拦：`v1:schema-check:purchase` 会对不上就判红。
        quantity: '报货数量', returnReason: '退货原因', purchaseType: '采购类型',
        // ⭐⭐ 2026-10-08（业务负责人亲自批准的口径）：「实际数量」「发生金额」两列都落在
        //   **「报货批次」那一行**。语义（她的原话）：
        //     「**录入数量**：我们报单时候的数量；**实际数量**：我们到货的数量；
        //      **发生金额**：这一次供应商的金额」。
        //   · 「实际数量」= **代码算出来的**实际到货数合计（`plan.rows` 的 `actual` 求和，
        //     `actual = 0` 的行加 0 ⇒ 与库存口径一致）。
        //   · 「发生金额」= **她在卡片表单里填的整批金额**（必填；服务端再校验一次数字）。
        //   ⚠️ 写入点**只有一处**：到货核对点「是」→ `PurchaseWebhookService.confirmArrival`
        //     → `PurchaseOrderBatchService.writeAcceptance`（2026-10-09 起这里**只写**这两列，
        //       「到货文字说明（该列已从真表退场）」的写入已随生产表那两列的删除一起退场）。
        //     「录入数量」在上面**只读不写**，两列不是一回事，别混。
        //   ⚠️ 真表上的列类型未在本机核实（本机 .env 指向的测试 Base 与生产**不对齐**，
        //     那张「报货批次」只有 4 列）；按仓库既有金额列的先例（「实收金额」）写 **Number**。
        //     若真表是文本列，写数值可能被判 `*ConvFail` —— 那种情况**停下来报告**，
        //     不要改成"写字符串"了事（会与数字列冲突）。
        actualQuantity: '到货数量',
        actualAmount: '货单金额',
        // 2026-11-20：验收成功时按当前供应商写「应到 / 实到 / 多到」。
        differenceAnalysis: '差异分析',
      },
    },
    // ⚠️ 这里原先有 `purchaseInbound`（表名「采购入库」，tableId `tblK3Uzd0nN1GJrr`）
    //    ——**整段已删除（2026-10-07 深夜）**。业务负责人的口径（逐字）：
    //      「甲 **不再写任何入库明细**：只更新「报货批次」（到货状态=已到货 + 到货文字说明（该列已从真表退场） + 确认状态）
    //       + **加库存**（库存流水 / 实时库存照写）—— 也就是"**入库明细表整个不要了**"」
    //    她在生产 Base 里**把这张表整个删掉了**。删除的理由与后果（与「到货验收」那次同一形状）：
    //      · 留着映射 ⇒ 部署闸门 `v1:schema-check:*` 按 tableId 去问一张不存在的表，直接判红；
    //      · 代码里任何一次 create/update 都会打到不存在的表。
    //    ⇒ 到货链路现在只做两件事：**更新「报货批次」那一行**（到货文字说明（该列已从真表退场） / 确认状态 / 到货状态）
    //      ＋ **逐条 `inventory.applyPurchase`**（「库存流水」+「实时库存」）。
    //    ⚠️ 连带清理（"两个都删才不留坑"）：
    //      · `inventoryLedger.purchaseInbound`（「关联采购」）**也没了** —— 对端关联列随表一起删，
    //        所以映射与写入点（`STOCK_MOVEMENTS[采购增加].ledgerSource`）两个都删；
    //      · `v1SchemaScopes` 的 purchase / inventory 范围与尺码关联清单同步去掉这张表；
    //      · `config/purchaseBehaviors.js`（采购环节 `PURCHASE_IN`）的唯一消费者就是
    //        入库行的「采购行为」⇒ 一并退场（代码从 git history 可查，别再凭空发明一份）。
    //    ⚠️ 历史沿革（写给人看）：到货明细曾写在 temp 链路「鞋盒/报货单 → 采购到货 → 采购入库」上，
    //      那条链路 2026-10-05 退场、2026-10-07 晚「到货验收」表被删、**深夜「采购入库」表也被删**。
    inventoryLedger: {
      tableName: '库存流水',
      tableId: getEnv('FEISHU_V1_INVENTORY_LEDGER_TABLE_ID'),
      fields: {
        // ⚠️ 2026-10-12 只读核过生产真表：**「库存流水号」这一列已经不在表里了**
        //    （原来它是自动编号 `type=1005`）。按 AGENTS 的"两个都删"：
        //      · 映射 → **就是这里，删掉**；
        //      · 写入点 → 核过**本来就没有**（全仓 `ledgerNo` 只有这一处映射，
        //        `inventoryService` 里只剩一句列清单注释提到它，已同步改掉）。
        //    ⇒ 两半都清干净了，不会留"永远空着的列"或"抛未配置语义字段"的坑。
        product: '编号',
        size: '尺码',
        quantityChange: '变动数量',
        behavior: '库存行为',
        // 只读：用于工作台「库存流水」按创建时间倒序；不是写入字段。
        ledgerCreatedAt: '创建时间',
        salesDetail: '关联销售',
        // ⭐ 2026-10-08 补刀（业务负责人口径，逐字）：
        //   「【库存流水.关联采购】**还在**（关联类型），指向 已删除的「采购入库」⇒ 所以它的处置
        //    （删掉这个映射、不再传关联 id）是对的，继续写必然失败，**改成了报货批次**」
        //   ⇒ 她在生产真表里把这一列**改成了指向「报货批次」(`tblwezby9wRea9qi`)**，
        //     所以映射**加回来**，采购加库存的流水**写批次那一行的 record id**。
        // ⚠️ **语义键名换成 `purchaseBatch`（不再是 `purchaseInbound`）**：老名字说的是那张
        //   **已被整表删除**的「采购入库」表 —— 留着它，"这一列指向哪张表"永远是错的；
        //   新名字与表键 `purchaseOrderBatch`（报货批次）同源，一眼能看出对端是谁。
        // ⚠️ 它**只写不查**：不参与任何幂等判据（`source_record_id` 仍是
        //   `purchase_increase:<批次身份>|<货品>|<尺码>` 三元组）。与"按来源回查"那个
        //   `ledgerSource` 的分工见 `inventoryService.STOCK_MOVEMENTS[采购增加].ledgerLink`。
        // ⚠️ 历史沿革（写给人看）：本映射 2026-10-07 深夜随「采购入库」表被删过一次
        //   （那次是对的：继续指向那张表必然失败）；2026-10-08 她改成指向「报货批次」后补回。
        purchaseBatch: '关联采购',
        // 「操作人」= 飞书【人员】字段（type=11）。业务负责人 2026-10-06 在生产表新增。
        // ⚠️ 只有【人工调整】会写它（谁点的）；自动链路（销售扣减 / 采购入库）留空——
        //    这样"有值 = 人干的，空 = 系统干的"，人员字段也写不了"系统"这种字符串。
        operator: '操作人',
          // ⚠️ 「发生时间」已由业务负责人 2026-10-05 从生产表删除（表里现在只有「创建时间」）；
          // 映射留着会让部署闸门 v1:schema-check 直接红，因此同步删掉。
        stockKey: '库存键',
      },
    },
    salesSummary: {
      tableName: '销售汇总',
      tableId: getEnv('FEISHU_V1_SALES_SUMMARY_TABLE_ID'),
      fields: { openingCash: '开门现金', withdrawalCash: '拿走现金' },
      readOnlyFields: {
        saleDate: { name: '每日', type: 5, writable: false }, // 2026-12-07 改名：销售日→每日（代码跟着表走）
        receivedCash: { name: '入账现金', type: 19, writable: false },
        closingCash: { name: '实时现金', type: 20, writable: false }, retainedCash: { name: '留存资金', type: 20, writable: false }, douyinSettlement: { name: '抖音结算款', type: 20, writable: false }, settlementStatus: { name: '结算状态', type: 20, writable: false },
      },
    },
    // ⭐⭐ 2026-11-09（业务负责人）：「点「批量打印」进的是飞书表单链接，后续就只用这个了」
    //   ⇒ 批量打印 = 她填这张表的飞书表单；后端监听该表**新增记录**自动打印（见
    //   `services/labelPrintFormIntakeService.js` + `routes/larkEvents.js` 的 table_id 分派）。
    labelPrintRequest: {
      tableName: '标签打印',
      tableId: getEnv('FEISHU_V1_LABEL_PRINT_REQUEST_TABLE_ID'),
      fields: {
        product: '打印货号',
        source: '来源',
        group: '货品组',
        printedBy: '打印者',
      },
    },
    // 2026-12-21：销售凭证打印（纸质队列 + 电子生成）请求留痕。独立新表，不复用标签打印。
    voucherPrintLog: {
      tableName: '凭证打印',
      tableId: getEnv('FEISHU_V1_VOUCHER_PRINT_LOG_TABLE_ID'),
      ...require('./voucherPrintLogTable').VOUCHER_PRINT_LOG_TABLE,
    },
    liveInventory: {
      tableName: '实时库存',
      tableId: getEnv('FEISHU_V1_LIVE_INVENTORY_TABLE_ID'),
      // 2026-11-11：FIFO 选行依据（飞书自动字段；只读）。缺失创建时间的旧行按「最早」处理。2026-12-07 加 recordID（公式=货品记录ID）。
      readOnlyFields: Object.freeze({
        createdAt: Object.freeze({ name: '创建时间', type: 1001, writable: false }), recordId: Object.freeze({ name: 'recordID', type: 20, writable: false }),
      }),
      fields: {
        stockKey: '库存键',
        product: '编号',
        warehouseStaff: '仓库员',
        size: '尺码',
        updatedAt: '更新时间',
        // 2026-11-11：状态**只做展示/统计**，不参与库存判断（有记录就是库存；空状态也算）。
        state: '所属状态',
        // 2026-11-11：当季复选框。季节与所属状态相互独立。
        season: '当季',
        // 「品类」是飞书**公式**列（2026-10-06 只读核过测试 Base：liveInventory.品类
        // type=20，取值就是品类名，如「休闲鞋」「单鞋」；生产真表同一份形状见
        // docs/inventory-adjustment-plan-2026-10-06.md 的只读实测）。
        // 工作台「换季调整（按品类批量）」用它分组；代码只读、不写。
        // ⚠️ 若哪天它被删掉或改名，`v1:schema-check:inventory` 会当场判红。
        category: '品类',
        // 「这一双是某次库存操作创建的第 N 双」。实时库存是一双一条，
        // 没有这个键就无法在 create 结果未知时判断该不该补建。
        operationItemKey: '库存操作键',
        // ⭐ 2026-11-11（业务负责人新增，同步到本映射）：**查找引用（type 19）**，
        //   值 = 该库存行关联的「货品信息」记录 ID（与货品 record_id 一致）。
        //   用途：扫码打印**精确读**这一款的库存行（飞书 filter `CurrentValue.[recordID]="rec…"`），
        //   不再整表读 1335 行。只**读**、不写（本列由飞书按关联自动算）。
        //   ⚠️ 删掉/改名 ⇒ `v1:schema-check:inventory` 当场判红（不会静默退回整表读）。
        recordId: 'recordID',
      },
    },
};

module.exports = { TABLES };
