const test = require('node:test');
const assert = require('node:assert/strict');
const { V1BitableGateway, linkedRecordIds, textValue } = require('../src/services/v1BitableGateway');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const schema = {
  appToken: 'app_v1',
  tables: {
    sample: {
      tableName: '测试表',
      tableId: 'tbl_sample',
      fields: { name: '名称', quantity: '数量' },
    },
  },
};

test('V1 gateway maps semantic keys to current Chinese field names', () => {
  const gateway = new V1BitableGateway({ schema, client: {} });
  assert.deepEqual(gateway.fields('sample', { name: 'A', quantity: 2 }), { 名称: 'A', 数量: 2 });
  assert.throws(() => gateway.fields('sample', { missing: 'x' }), /未配置语义字段/);
});

test('V1 gateway schema validation caches within TTL + single-flight（2026-10-26 慢请求）', async () => {
  let calls = 0;
  let clock = 1000;
  const client = {
    bitable: {
      appTableField: {
        list: async () => {
          calls += 1;
          return { code: 0, data: { items: [{ field_name: '名称' }, { field_name: '数量' }], has_more: false } };
        },
      },
    },
  };
  const gateway = new V1BitableGateway({ schema, client, validationTtlMs: 5000, now: () => clock });
  await Promise.all([gateway.validateTable('sample'), gateway.validateTable('sample')]);
  assert.equal(calls, 1, 'TTL 内并发也只打一次 field.list');
  clock += 5001;
  await gateway.validateTable('sample');
  assert.equal(calls, 2, 'TTL 过期后重新校验');
});

test('V1 gateway schema validation reports renamed or missing fields', async () => {
  const client = {
    bitable: {
      appTableField: {
        list: async () => ({ code: 0, data: { items: [{ field_name: '名称' }], has_more: false } }),
      },
    },
  };
  const gateway = new V1BitableGateway({ schema, client });
  await assert.rejects(() => gateway.validateTable('sample'), /缺少 V1 字段: 数量/);
});

test('字段更新走全量定义：保留已有 options 并追加新选项', async () => {
  const calls = [];
  const client = {
    bitable: {
      appTableField: {
        list: async () => ({
          code: 0,
          data: {
            items: [{
              field_id: 'fld_category', field_name: '种类', type: 3,
              property: { options: [{ name: '腰带', color: 1 }, { name: '鞋油', color: 2 }] },
            }],
            has_more: false,
          },
        }),
        update: async (payload) => {
          calls.push(payload);
          return { code: 0, data: { field: payload.data } };
        },
      },
    },
  };
  const gateway = new V1BitableGateway({ schema: { appToken: 'app', tables: { acc: { tableName: '其他配品', tableId: 'tbl_acc', fields: { category: '种类' } } } }, client, writeScheduler: null });
  await gateway.updateFieldDefinition('acc', '种类', {
    field_name: '种类', type: 3,
    property: { options: [{ name: '腰带', color: 1 }, { name: '鞋油', color: 2 }, { name: '新种类' }] },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path.field_id, 'fld_category');
  assert.deepEqual(calls[0].data.property.options.map((item) => item.name), ['腰带', '鞋油', '新种类']);
});

test('sales schema matches the live three-table field snapshot', () => {
  // ⚠️ 快照 = 生产「销售主表」**当前还存在的**列里我们关心的那些名字（2026-10-06 建四个状态维度、
  // 删「确认状态（旧）」「订单状态」；2026-10-08 加「赠品」「售后次数」；
  // ⭐ 2026-10-09 她**又删了 5 列**并已同步代码 —— 见下）。
  // 映射指到快照里没有的名字 = 静默失效；
  // 而映射**指回已删除的旧列** = 生产上闸门当场报「缺少 V1 字段」。
  const fields = {
    // ⭐ 2026-10-08：她又在销售主表加了**「赠品」**一列（文本），并**把「销售明细.赠品」整列删掉**
    //（逐字：「写入的落点放在销售主表里的赠品，销售明细没有赠品了」）—— 快照同步：
    // 赠品只在 salesEntry 这一侧，明细那一侧**不能再有它**（下面单独钉住）。
    // ⭐ 2026-10-08：她又在销售主表加了**「售后次数」**（数字，默认为 0；逐字：
    // 「我增加了一个字段：**售后次数**，默认为 0……根据**售后行为去叠加**这个数量」）
    // —— 快照同步；写入点是 `services/afterSalesService.js` 的 `countAfterSales`。
    // 🔴🔴 2026-10-09：她**从生产表删掉了 5 列** —— 原话 / 解析状态 / 解析结果摘要 /
    // 失败原因 / 消息链接（她的口径：「我们要用扫码」＋「解析状态就是我们对于原话的解析」）。
    // ⇒ 快照里**也把这 5 个名字去掉**：这一来，下面那条"映射 ⊆ 快照"的循环就**自动变成守门用例** ——
    // 谁把映射加回来，这条当场红（`still maps deleted field 原话`）。
    // 映射 + 写入点一起删的完整记录见 `config/v1BitableSchema.salesEntry` 段。
    // ⭐ 2026-10-16：她**又加了一列「总金额」**（货币/数字；逐字：「我在销售主表里面加了一个
    //    货币字段，叫做「**总金额**」……记录我们「**一单多货**」时需要判断的**累计金额**，
    //    也是**它的写入地方**」）⇒ **快照同步**：
    //    · 改前逐字（本行的数组）：`'售后次数'],`
    //    · 改后逐字：`'售后次数', '总金额'],`
    //    · 依据 = 她 2026-10-16 那句 ＋ Lead 的**生产只读**核对（官方 SDK `appTableField.list`：
    //      名字「总金额」· `type=2` · `property={"currency_code":"CNY","formatter":"0"}`；
    //      ⚠️ 本机**没有生产凭证**（AGENTS 第 8 条）⇒ 这条快照**我核不到生产**，
    //      按 Lead 给的只读事实同步；真表若没有这一列，闸门在上线前会当场报红，不静默）。
    //    写入点 = `services/salesOrderService.js` 的 `_confirm`（与赠品同一次 PATCH）。
    salesEntry: ['收款状态', '录单日', '写入状态', '销售单号',
      '录单人', '待交付数量', '交付数量', '交易类型', '赠品说明',
      '售后次数', '总金额', '鞋类总额', '配品', '配品总额', '售后类型', '售后人', '备注', '销售凭证'],
    // 2026-11-23：生产删除「采购明细」；新增公式列「recordID」= 编号关联货品的 record_id。
    salesDetail: ['销售单价', '履约状态', '销售明细ID', '销售单号', '销售日', '交付日', '尺码', '实收金额', '编号', '配品', '交易类型', '库存数量', 'recordID'],
    // 「支付方式」已被产品负责人改名为「收款方式」，并新增了「收支方向」。
    // ⭐ 2026-10-08：9 点推送【现货待收】按**收款明细的「交易类型」**筛
    //（她的口径：「未收款且**交易类型是现货**」）⇒ 映射加上这一列；
    // 同时那个 7 天窗口按**收款明细的创建时间**算 ⇒ 映射也加上「创建时间」
    //（飞书**自动**时间列，type=1001 —— 代码只读、一行都不写）。
    // ⭐ 2026-10-12：业务负责人定了「收款明细ID」= `{销售单号}-收款-{两位序号}`（写入点在
    //    `services/paymentService`）⇒ 映射与这份快照同步加上它。
    paymentRecord: ['支付方式', '关联销售单', '交易金额', '收付日', '钱款状态', '收支方向',
      '交易类型', '创建时间', '交易明细ID'],
  };
  for (const [tableKey, actual] of Object.entries(fields)) {
    for (const name of Object.values(V1_BITABLE_SCHEMA.tables[tableKey].fields)) {
      assert.ok(actual.includes(name), `${tableKey} still maps deleted field ${name}`);
    }
  }
  assert.equal(V1_BITABLE_SCHEMA.tables.paymentRecord.tableName, 'S交易明细');
  // ⭐ 赠品的落点（2026-10-08）：**只在销售主表**；明细不再有 `gift` 映射。
  assert.equal(V1_BITABLE_SCHEMA.tables.salesEntry.fields.gift, '赠品说明');
  assert.equal(V1_BITABLE_SCHEMA.tables.salesDetail.fields.gift, undefined);
  // 🔴 2026-10-09：这 5 列已被她删掉 ⇒ 映射**一个都不许留**（留了就是写库 FieldNameNotFound）。
  for (const key of ['originalText', 'parseStatus', 'parseSummary', 'failureReason', 'messageLink']) {
    assert.equal(V1_BITABLE_SCHEMA.tables.salesEntry.fields[key], undefined,
      `${key} 的物理列已被她删除 ⇒ 映射必须一起删`);
  }
});

test('relation and display helpers only accept evidenced link shapes (#1074)', () => {
  // 有真实接口证据的两种形状：listAll/get → record_ids；search/getBatch → link_record_ids
  assert.deepEqual(linkedRecordIds([{ record_ids: ['rec_5'], table_id: 'tbl_order',
    text: 'XSD-20260925-0062', type: 'text' }]), ['rec_5']);
  assert.deepEqual(linkedRecordIds({ link_record_ids: ['rec_4'] }), ['rec_4']);
  assert.deepEqual(linkedRecordIds({ record_ids: ['rec_6', 'rec_7'] }), ['rec_6', 'rec_7']);
  // 🔴 无证据的历史形状一律不猜（issue #1074：留着只会掩盖写错表 / 写错字段）
  assert.deepEqual(linkedRecordIds(['rec_1', { record_id: 'rec_2' }, { id: 'rec_3' }]), []);
  assert.deepEqual(linkedRecordIds({ record_id: 'rec_2' }), []);
  assert.deepEqual(linkedRecordIds({ id: 'rec_3' }), []);
  assert.deepEqual(linkedRecordIds('rec_1'), []);
  assert.equal(textValue([{ text: 'A' }, { name: 'B' }]), 'A,B');
  // ⭐ getBatch 的单元格不是 [{text}] 而是 {type,value:[{text}]}；必须拆开，不能 [object Object]
  assert.equal(textValue({ type: 1, value: [{ text: '906|黑色|男', type: 'text' }] }), '906|黑色|男');
  assert.equal(textValue({ type: 1, value: [{ text: 'A' }, { text: 'B' }] }), 'A,B');
  assert.equal(textValue({ value: { text: '嵌套' } }), '嵌套');
});

// 2026-10-06 线上事故：没有硬编码兜底的表（「尺码管理」「其他配品」）在 .env 之前
// 被 require，tableId 被冻结成空串，于是请求打到 `.../tables//records`，
// 飞书回 404 `404 page not found`——报错里看不出是哪张表没配。
// 现在每个真正要访问多维表格的方法都必须当场抛错，并且**一个请求都不发出去**。
// （加固前只有 listFields 有这层守卫，create / update / get / delete / listAll 会带着空 ID 发请求。）
test('空 table_id 必须在发请求之前就被拦下，并指名是哪张表', async () => {
  const unconfigured = {
    appToken: 'app_v1',
    tables: {
      // 模拟「其他配品 / 尺码管理」这类没有硬编码兜底的表：未配置就是空串。
      accessory: { tableName: '其他配品', tableId: '', fields: { name: '名称' } },
    },
  };
  let calls = 0;
  const spy = async () => { calls += 1; return { code: 0, data: {} }; };
  const client = {
    bitable: {
      appTableRecord: { create: spy, update: spy, get: spy, delete: spy, list: spy },
      appTableField: { list: spy },
    },
  };
  const gateway = new V1BitableGateway({ schema: unconfigured, client });

  await assert.rejects(() => gateway.create('accessory', { name: '腰带' }), /“其他配品”未配置 table_id/);
  await assert.rejects(() => gateway.update('accessory', 'rec_1', { name: '腰带' }), /“其他配品”未配置 table_id/);
  await assert.rejects(() => gateway.get('accessory', 'rec_1'), /“其他配品”未配置 table_id/);
  await assert.rejects(() => gateway.delete('accessory', 'rec_1'), /“其他配品”未配置 table_id/);
  await assert.rejects(() => gateway.listAll('accessory'), /“其他配品”未配置 table_id/);
  await assert.rejects(() => gateway.listFields('accessory'), /“其他配品”未配置 table_id/);

  assert.equal(calls, 0, '空 table_id 时不得向多维表格发出任何请求');
});
