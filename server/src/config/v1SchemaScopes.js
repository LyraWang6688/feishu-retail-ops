const V1_SCHEMA_SCOPES = {
  // accessory（其他配品）保留在销售范围：资金页赠品候选需要它（配品= true）。
  // ⚠️ `customerCredit`（「客户往来货款」）已从这里**删除**（2026-10-08）：
  //    业务负责人把那张表**整表删除**了 ⇒ 留着它 = 闸门去问一张不存在的表，
  //    `v1:schema-check:all` 直接判红（TableIdNotFound 1254041）。
  //    售后 prepaid 通路随之下线（见 services/afterSalesService.assertPrepaidAvailable）；
  //    等她定了「已留存」的新落点，把新表加回这个列表即可。
  // ⭐⭐ 2026-10-17（业务负责人指令）：「**把 2、3、17 加进 sales 闸门范围**」——
  //   2 = 颜色管理（`color`）· 3 = 品类管理（`category`）· 17 = P交易明细（`paymentTransaction`）。
  //   为什么：这三张之前**不在任何 scope** ⇒ 表被删 / 漏配时 `v1:schema-check` **不会红**（运行时才炸）。
  //   ⚠️ 2026-11-20：验收/退货使用 P交易明细；P发生明细已删除。
  //   ⚠️ `color` / `category` 在 `product` 里是**关联字段** ⇒ 本闸门会去查它们**自己的字段名**；
  //      `product.颜色/类别` 这两个字段的**存在性**仍由 `validateTable('product')` 钉着 ✓
  // ⭐ 2026-10-17（同一条指令的追加）：「**团购券管理这个数据表也需要**」——
  //   它原来刻意不进闸门（"可选项不拦部署"），现在**进 sales**；schema 里有 5 个字段映射
  //   （券名称 / 售价 / 面值 / 平台结算款 / 销售状态）⇒ 闸门会**逐字段**验 ✓
// ⭐ 2026-12-09：销售赠品逐件落库的「赠品管理」也进 sales 闸门 —— 漏配 tableId / 列改名时
  //   部署前就红，而不是等销售成功后写赠品时才发现（写失败虽不影响销售，但会静默少数据）。
  sales: ['product', 'color', 'category', 'accessory', 'paymentMethod', 'salesEntry', 'salesDetail', 'paymentRecord', 'groupBuyVoucher', 'salesSummary', 'customerFunds', 'afterSalesLedger', 'giftRecord'],
  purchase: [
    'product',
    'supplier',
    // ⛔ `purchaseReport`（「信息填写」，tableId `tblo0ffzFt7vyQw2`）**已从 schema 与这里一并删除
    //    （2026-10-09）**：业务负责人把那张表**整个从 Base 删掉**了（`TableIdNotFound` 1254041），
    //    口径是**「自然语言 ＋ AI 录入」整套退场** ⇒ 供应商文字报单这条入口退场。
    //    留着它 = 部署闸门去问一张不存在的表、`v1:schema-check:all` 持续判红（就是本次要修的那件事）。
    'purchaseRequest',
    'accessoryPurchaseDetail',
    'purchaseOrderBatch',
    'paymentTransaction',
    // 2026-12-16：验收快递费写入「费用流水」⇒ 纳入采购闸门（漏字段/表 ID 会在部署前红）。
    'expenseLedger',
    // 「往来款」初始化余额（只读）。纳入采购闸门，漏配 tableId 时部署前就红。
    'supplierBalanceInit',
    // ⚠️ 2026-10-09 新表「P交易明细」曾**刻意不在这里**（真表只有主字段「文本」、无业务列）；
    //    ⭐ 2026-10-17 她已指令把它纳入 **sales**（只验表存在、不验列）⇒ 见 sales 那段注释 ✓
    // ⚠️ `purchaseArrival`（「到货验收」）已从 schema 与这里**一并删除**（2026-10-07 晚）：
    //    业务负责人把那张表整个删了，到货落点搬到「报货批次」。
    //    留着它 = 部署闸门 `v1:schema-check:purchase` 去问一张不存在的表，直接判红。
    // ⚠️ `purchaseInbound`（「采购入库」）同理，**2026-10-07 深夜被她整表删除**：
    //    到货链路只保留「更新报货批次 + 加库存」⇒ 不再有入库明细行。
    //    留着它同样是"闸门去问一张不存在的表"，而且代码里也不该再有任何读写点。
  ],
  inventory: ['product', 'behavior', 'sizeManagement', 'salesDetail', 'inventoryLedger', 'liveInventory'],
  // ⭐ 2026-11-09：「批量打印」飞书表单写的「标签打印」表（只映射「打印货号」）。
  labelPrint: ['labelPrintRequest', 'voucherPrintLog'],
  // 2026-11-27：人员管理三表纳入闸门（花名册 / 角色管理 / 考勤记录）。
  //   ⚠️ 之前只在 schema 里登记、不在任何 scope ⇒ all 闸门不会问这三张表。
  // 2026-12-03：工资结算表纳入人员闸门（花名册 / 角色管理 / 考勤记录 / 工资结算）。
  staff: ['staff', 'staffRole', 'attendance', 'salarySettlement'],
};

V1_SCHEMA_SCOPES.all = [...new Set(Object.values(V1_SCHEMA_SCOPES).flat())];

const getV1SchemaScope = (scope = 'sales') => {
  const key = String(scope || 'sales').trim().toLowerCase();
  const tables = V1_SCHEMA_SCOPES[key];
  if (!tables) throw new Error(`未知 Schema 范围: ${scope}`);
  return { key, tables };
};

// 「尺码」已从数字字段改为单选关联「尺码管理」。validateTables 只核对字段名，
// 看不出数字、多选或指错表，所以每个范围都要显式声明需要核对关联的表，
// 而不是让运维记住只有 inventory/all 覆盖这件事。
const V1_SIZE_LINK_TABLES = {
  sales: ['salesDetail'],
  // 「采购入库」表已删（2026-10-07 深夜）⇒ 它的尺码关联不用再核；报货信息照旧。
  purchase: ['purchaseRequest'],
  inventory: ['salesDetail', 'inventoryLedger', 'liveInventory'],
};
V1_SIZE_LINK_TABLES.all = [...new Set(Object.values(V1_SIZE_LINK_TABLES).flat())];

const getV1SizeLinkTables = (scope = 'sales') => V1_SIZE_LINK_TABLES[getV1SchemaScope(scope).key] || [];

// 幂等键字段同样必须真实存在，且是文本字段（见 infrastructure/idempotencyKey.js）。
// 采购批次 / 采购申请 / 实时库存的写入都靠它做「先回查再创建」，字段缺失时
// 宁可部署门槛拦下来，也不能等到用户确认采购时才报错。
// ⚠️ sales 这一档**现在是空的**（2026-10-08）：原先唯一的条目是「客户往来货款.业务事件ID」，
//    那张表被她整表删除、prepaid 通路下线 ⇒ 条目删除，但**这一档结构保留**，
//    等她定下「已留存」的新表再把新表的键列加回来。
const V1_IDEMPOTENCY_KEY_TABLES = {
  sales: [{ tableKey: 'afterSalesLedger', keyField: 'requestId' }],
  purchase: [
    { tableKey: 'purchaseOrderBatch', keyField: 'idempotencyKey' },
    { tableKey: 'purchaseRequest', keyField: 'idempotencyKey' },
  ],
  inventory: [{ tableKey: 'liveInventory', keyField: 'operationItemKey' }],
};
V1_IDEMPOTENCY_KEY_TABLES.all = [...new Map(Object.values(V1_IDEMPOTENCY_KEY_TABLES).flat()
  .map((entry) => [`${entry.tableKey}.${entry.keyField}`, entry])).values()];

const getV1IdempotencyKeyTables = (scope = 'sales') =>
  V1_IDEMPOTENCY_KEY_TABLES[getV1SchemaScope(scope).key] || [];

module.exports = {
  V1_SCHEMA_SCOPES,
  V1_SIZE_LINK_TABLES,
  V1_IDEMPOTENCY_KEY_TABLES,
  getV1SchemaScope,
  getV1SizeLinkTables,
  getV1IdempotencyKeyTables,
};
