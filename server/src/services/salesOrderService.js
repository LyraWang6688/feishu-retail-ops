const {singleLinked, textValue} = require('./v1BitableGateway');
const { strictLinkedRecordIds } = require('./strictLinkIds');
const { V1ReferenceResolver, relation } = require('./v1ReferenceResolver');
const { readSaleLinkedRecord } = require('./salesRecordReader');
const { nextId, createState } = require('./salesRecordIds');
const { withSalesReadRetry } = require('./salesReadRetry');
const { PaymentService } = require('./paymentService');
const { createAccessorySaleOrderService, createAccessoryOrderNoCache } = require('./accessorySaleOrderService');
const { SalesProgressService, cents } = require('./salesProgressService');
const { createSizeReferenceAccess } = require('./sizeReferenceService');
const { sellableKindOf } = require('../config/sellableKinds');
// ⭐ 2026-10-18：明细初始履约状态来自写计划（现货/预定同一处配置）
//   ＋ ⭐⭐ 2026-10-18（第 4 步提速）：**每张表这次真正写哪些字段**也来自同一份配置
//     （`TABLE_FIELDS`）—— 一次收口那一下（总金额 + 赠品 + 写入状态）按它取键，不散写。
const { initialFulfillmentStatusFor, TABLE_FIELDS } = require('../config/salesWritePlan');
// ⭐ 2026-10-18（第 4 步提速）：一次收口的实现搬到 `services/sales/oneShotWrite.js`（本文件净增受限）
const { finalizeSalesEntryOnce } = require('./sales/oneShotWrite');
const { SALES_STATUS_WRITE_VALUES: WRITE } = require('../config/salesStatusDimensions');
// ⭐ 赠品的落点/归一（业务负责人 2026-10-08：落点从「销售明细」搬到「销售主表」）。
//   分隔符与占位文案都在那份 config 里；这里只负责按它的规则算与写。
const { giftTextOfItem, mergeGiftTexts } = require('../config/salesGift');
const { CRITICAL_READ_RETRY } = require('../config/gatewayReadRetry');
const { SalesStatusWriter } = require('./salesStatusWriter');
const { logInfo, logWarn, logError } = require('../utils/logger');
const { mergeCorrelation } = require('../utils/correlationFields');

const positiveInteger = (value, label) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`${label}必须是正整数`);
  return number;
};

class SalesOrderService {
  constructor({ gateway, references, payments, progress, sizeReferences, status, accessorySales } = {}) {
    if (!gateway) throw new Error('SalesOrderService requires gateway');
    this.gateway = gateway;
    this.references = references || new V1ReferenceResolver(gateway);
    this.payments = payments || new PaymentService({ gateway, references: this.references });
    this.progress = progress || new SalesProgressService({ gateway });
    // 四个状态维度的唯一写入口（名字与取值都在 config/salesStatusDimensions）。
    this.status = status || new SalesStatusWriter({ gateway });
    this.accessorySales = accessorySales || null;
    // 「尺码」已改为关联「尺码管理」：写入前要解析出关联记录，幂等比对也要按关联记录比。
    this.getSizeReferences = createSizeReferenceAccess({ gateway: this.gateway, sizeReferences });
    this.queue = Promise.resolve();
  }

  // ⚠️ 关联键走**尾部可选参数**（`options.correlation`），**不塞进 `input`**。
  //    统一约定：既有业务入参对象的形状一个字段都不变（哪天真被谁改坏了，
  //    既有测试里的逐字 deepEqual 会当场挂掉）。
  confirm(input, options = {}) {
    const next = this.queue.then(() => this._confirm(input, options), () => this._confirm(input, options));
    this.queue = next.catch(() => undefined);
    return next;
  }

  async _confirm(input, options = {}) {
    const salesEntryRecordId = input.salesEntryRecordId;
    if (!salesEntryRecordId) throw new Error('缺少销售主表 record_id');
    if (!Array.isArray(input.items) || !input.items.length) throw new Error('至少需要一条销售明细');
    await this.gateway.validateTables?.(['product', 'paymentMethod', 'salesEntry', 'salesDetail', 'paymentRecord']);
    // ⭐⭐ 2026-10-16（task-62 · 货/钱分离）：`input.fundsDeferred === true` = **只写「货」那一半**。
    //
    //   她的口径（逐字）：「**货和资金是可以分开的**……**销售主表和销售明细，只要货品信息那一页填完，
    //   里面的金额就是定了的**……**什么时候付款、分几次付、付款方式是什么，是在资金页里面去确定的**」
    //   ⇒ 这一跑：主表（总金额 / 赠品 / 交易类型）＋ 销售明细 ＋「销售状态=已写入」**照写**；
    //      🔴 **不写「钱」那一半**：**0 条收款明细**（连那条【未收款】也不写）·
    //         **不置「资金状态」**（它停在上面那次 `未写入`——正是她"待补充"在表里的样子）。
    //
    //   🔴 三条纪律：
    //     · **显式布尔**（`=== true`）：没传 / 传别的值 ⇒ 下面**每一个字节与今天逐字一致** ✗
    //       （不许写成 truthy 判断 —— 那一改就会把 `undefined` 之外的东西也当成"分离"）；
    //     · **钱那一半仍然只有一条路**：资金页那一跑拿**同一个 `salesEntryRecordId`**再走一次
    //       本函数（同一条 `累计 − 已收 ⇒ 那条【未收款】`口径）⇒ 幂等不拆 ✓；
    //     · **货那一跑不许带收款**（下面当场抛）：带了就是"两个口都能写钱"，
    //       那种形状迟早写出两遍账 —— 宁可当场拦住。
    const fundsDeferred = input.fundsDeferred === true;
    if (fundsDeferred) {
      const paymentsGiven = (Array.isArray(input.payments) && input.payments.length > 0)
        || Boolean(input.totalPaid) || Boolean(input.paymentMethod);
      // `owed: 0` 与"没说欠"同义（见下面 `owedStated` 那一段）⇒ 不算"带了收款"。
      const owedGiven = !(input.owed === undefined || input.owed === null
        || String(input.owed).trim() === '' || Number(input.owed) === 0);
      if (paymentsGiven || owedGiven) {
        throw new Error('「货钱分离」的货那一跑不许带收款：钱那一半由资金页那一跑写');
      }
    }
    // ⭐⭐ 2026-10-18（第 4 步提速）：**资金页一次跑完** —— 显式布尔（`=== true`）：
    //   · `oneShot`      = 这一跑要写「明细 + 收款」，但**不在本函数收口**：
    //                      总金额 / 赠品 / 写入状态留给调用方在**库存 + 履约成功之后**
    //                      用 `finalizeOneShot` **一次**写完（省掉主表上那 N 次 PATCH）；
    //   · `freshOneShot` = **第一次**（这一单还没有明细 / 收款 / 赠品）⇒ 允许省掉两次整表读
    //                      （主表那条 + 销售明细那条）。**重试绝不许带它** —— 由调用方按会话标记
    //                      决定（`config/salesWritePlan.SESSION_FLAGS.childrenStarted`）。
    //   ⚠️ 不传 / 传 false ⇒ 下面每一个字节与改前逐字一致。
    const oneShot = input.oneShot === true;
    const freshOneShot = oneShot && input.freshOneShot === true;
    if (oneShot && fundsDeferred) {
      throw new Error('「一次跑完」与「货/钱分离」不能同时开：前者自己写钱');
    }
    // ⭐ 关联键（2026-10-07 业务负责人拍板「日志改下吧！」）：
    //   这一整段（写主表状态 → 写销售明细 → 写收款明细 → 落表日志）以前**一个键都没有**，
    //   按 task_id grep 只能看到卡片那半，看不到明细 / 收款。
    //   ⚠️ 它只是**每次调用显式传下去的普通对象**，不落在 service 实例上
    //      （这些 service 是启动时构造的单例，放实例上会跨请求串台）。
    //   `sales_entry_record_id` 这一层自己就知道；`task_id` 由调用方（本地任务层）给；
    //   `order_no` 下面读过主表就补上（**不额外请求**：那条记录本来就要读）。
    let correlation = mergeCorrelation(options.correlation, { sales_entry_record_id: salesEntryRecordId });
    // 「入账中」落在四个维度字段上（旧「确认状态（旧）」那一列已被她整列删除）：
    //   · 销售状态 = 未写入（销售明细还没开始写）
    //   · 资金状态 = 未写入（收款明细还没开始写）
    // 显式写这两列（而不是留空），是为了让"到哪一步了"在表里看得见。
    // ⚠️ 2026-10-09：这里原来还有一句 `update(..., { failureReason: '' })`（重试时先清空
    //    「失败原因」）—— 那一列被她从生产表删掉了，**写入点随列一起删**
    //    （见 `config/v1BitableSchema.salesEntry` 段）。下游 catch 里那次回填同样删掉：
    //    失败现在只落在**状态维度**（销售/资金状态）＋ `v1.sale.post_failed` /
    //    `v1.sale.sync_pending` 日志上。
    if (fundsDeferred) {
      await this.status.writePending?.(salesEntryRecordId, correlation);
    }
    // A previous attempt may have completed all detail/receipt writes before a read failed.
    // The persisted task is the source of that stage on the next card callback.
    let financialRecorded = input.knownFinancialComplete === true;
    // 进度计数的口径：明细/收款**各写成功几条**（失败时用来区分"部分写入"和"全败"）。
    // 放在 try 外面，catch 里才能读到。
    let detailPlan = 0;
    let detailsPersisted = 0;
    try {
      // 销售明细的「交易类型」要表明这一行**自己**是哪种交易（业务负责人 2026-10-07）：
      // 「**但是实际到我们的销售明细里面，就这一单它是什么，那就是什么**」
      // —— 一张单可以同时有现货行与预付行，所以**逐行**写、每行单选。
      //
      // 取值优先级：
      //   ① 这一行自己的编码（`item.tradeTypeCode`，接线层从解析草稿带下来）
      //      → 解析成「行为管理」记录；同一个编码只解析一次（本地缓存，不重复读表）；
      //   ② 解析不出来 / 这一行没带编码 → **退回读主表已经写好的那条关联**
      //      （既有行为：主表写哪条，明细就写哪条 —— 单类型单走的就是这一条，逐字不变）。
      // 主表没解析出交易类型时（AI 没认出来）留空——空着比写错方向好。
      const entryFields = this.gateway.table('salesEntry').fields;
      // ⭐⭐ 2026-10-18（第 4 步提速 · 省一次整表读）：**第一次的一次跑**里，主表刚由货品页建出来
      //   —— 单号在会话/调用方手里（`input.orderNo`），赠品必然是空的（货品页一个字都没写它）。
      //   ⇒ 这一条 `get('salesEntry')` 可以**不读**（线上一读 ≈ 2–3 秒）。
      //   🔴 **只许第一次**（`freshOneShot`）：重试必须读回来做"已有赠品 / 已有明细"的比对，
      //     否则会把上一跑写过的赠品/明细当成不存在 ⇒ 覆盖或重复写 ✗。
      const suppliedOrderNo = String(input.orderNo || '').trim();
      const skipEntryRead = freshOneShot && suppliedOrderNo !== '';
      const entry = skipEntryRead ? null : await withSalesReadRetry(
        () => this.gateway.get('salesEntry', salesEntryRecordId), 'sale_entry_trade_type',
      );
      const tradeTypeRecordId = ''; // 主表已删「交易类型」列；明细只认自己那一行的编码
      // 单号就在这条**已经读到的**主表记录上 ⇒ 零额外请求地补进关联键。
      // 读不到（AI 还没生成 / 老单）就不写这个键，不是写一个空串。
      correlation = mergeCorrelation(correlation, {
        order_no: suppliedOrderNo || textValue(entry?.fields?.[entryFields.orderNo]),
      });
      // 编码 → 「行为管理」记录 id 的**一次解析、逐行复用**（同一编码不重复读表）。
      const tradeTypeByCode = new Map();
      const tradeTypeRecordIdForItem = async (code) => {
        const wanted = String(code || '').trim();
        if (!wanted) return tradeTypeRecordId;
        if (tradeTypeByCode.has(wanted)) return tradeTypeByCode.get(wanted);
        let resolved = tradeTypeRecordId;
        if (typeof this.references.resolveSalesTradeType === 'function') {
          try {
            resolved = (await this.references.resolveSalesTradeType(wanted)).recordId || tradeTypeRecordId;
          } catch (error) {
            // 解析不到**不阻塞入账**：退回主表那条（与接线层的口径一致：它只是审计字段）。
            logWarn('lark.sales.detail.trade_type.resolve_failed', {
              sales_entry_record_id: salesEntryRecordId, code: wanted, error: error.message,
            });
          }
        }
        tradeTypeByCode.set(wanted, resolved);
        return resolved;
      };
      const expected = [];
      for (const item of input.items) {
        // 可售品按属性走：当前只有鞋一种。
        const kind = sellableKindOf(item);
        // ⭐⭐ 2026-10-11（业务负责人选"方案甲"）：「**实收金额可以是空的**」——
        //   扫码建单允许"先只记货"（她什么钱都没填），她事后再去工作台订单列表逐件补。
        //   ⇒ **空 ⇒ 不写这一列、不计入合计**；
        //   🔴 **放宽只针对"缺省"**：**填了就必须 >= 0**（0 = 赠送/自用，负数拦住）。
        //   ⚠️ **「0」与「空」是两件事**：赔货那条路写的是**明确的 0**
        //      （`config/afterSales` 的 `newLineAmount: 0`），它走的是 `afterSalesService`
        //      自己的 `create`、**不经本函数**；读侧 `salesProgressService` 也用
        //      `textValue` 判真值 ⇒ `0` 仍算"已填"、空才算"没填"（两处口径一致）。
        const rawAmount = item.actualAmount;
        const amountKnown = !(rawAmount === undefined || rawAmount === null
          || String(rawAmount).trim() === '');
        const actualAmountCents = amountKnown ? cents(rawAmount, '销售明细实收金额') : 0;
        // ⭐ 2026-11-18（业务负责人）：**实收金额可以填 0**（赠送 / 自家穿），0 是显式金额，
        //   与"没填"不同；只有负数才拦。
        if (amountKnown && actualAmountCents < 0) throw new Error('销售明细实收金额不能为负数');
        if (positiveInteger(item.quantity, '销售数量') !== 1) {
          throw new Error(kind.requiresSize
            ? '一条销售明细只能记录一双鞋；请逐双说明实收金额'
            : '一条销售明细只能记录一件货品');
        }
        const row = {
          kind: kind.key,
          linkField: kind.detailLinkField,
          amountKnown,
          actualAmount: amountKnown ? actualAmountCents / 100 : null,
          // ⭐ 一件明细自己的赠品文本（有描述用描述；`gift=true` 没描述用占位；否则空）。
          //   ⚠️ 它**不再写进明细**（那一列已被她删掉），只在下面合并成**主表那一列**。
          gift: giftTextOfItem(item),
          fulfillmentStatus: kind.requiresFulfillment
            ? initialFulfillmentStatusFor(item.tradeTypeCode)
            : '已交付',
          // **这一行自己的**交易类型关联（单选）。
          tradeTypeRecordId: await tradeTypeRecordIdForItem(item.tradeTypeCode),
        };
        const product = await this.references.resolveProduct(
          { ...item, matchMode: 'sales' },
          { retry: CRITICAL_READ_RETRY },
        );
        const size = positiveInteger(item.size, '尺码');
        const sizeReference = await this.getSizeReferences().resolveByNumber(size);
        expected.push({ ...row, linkRecordId: product.recordId, size, sizeRecordId: sizeReference.recordId });
      }
      const payments = input.payments || (input.totalPaid && input.paymentMethod
        ? [{ amount: input.totalPaid, method: input.paymentMethod, operatorOpenId: input.operatorOpenId }]
        : []);
      if (payments.some((payment) => payment.status === '未收款')) {
        throw new Error('待收款记录由销售入账自动生成，请勿作为实际收款提交');
      }
      // ⚠️ 2026-10-11：**空的实收不计入合计**（`amountKnown` 为假 ⇒ 贡献 0），
      //    它不该被当成"卖了 0 元"，也不该让 `paidCents > totalCents` 的护栏永远触发。
      const totalCents = expected.reduce((sum, item) => (
        sum + (item.amountKnown ? cents(item.actualAmount, '实收金额') : 0)
      ), 0);
      const paidCents = payments.reduce((sum, payment) => sum + cents(payment.amount, '收款金额'), 0);
      // 配品金额也属于本次应收；鞋类 totalAmount 仍只写鞋（下方 totalCents 不动）。
      const payableCents = totalCents + Math.max(0, Math.round(Number(input.orderAccessoryTotalCents) || 0));
      if (paidCents > payableCents) throw new Error('本次收款超过本单实收金额');
      if ((input.knownRecordIds?.details || []).slice(expected.length).some(Boolean)) {
        throw new Error('已保存的销售明细数量超过当前草稿，已停止重试');
      }
      const table = this.gateway.table('salesDetail').fields;
      // ⭐⭐ 2026-10-18（第 4 步提速 · 省一次整表读）：**第一次的一次跑**里这一单肯定还没有明细
      //   （货品页只建主表；调用方用会话标记 `children_started` 保证"重试绝不带 freshOneShot"）。
      //   ⇒ 不读 `listAll('salesDetail')`（线上整表读 ≈ 3–4 秒）；`existing` 就是空数组，
      //     下面的"认领已有行"天然全部落空 ⇒ 批量建新行（行为与"读了发现为空"逐字同形）。
      const noKnownDetails = !(input.knownRecordIds?.details || []).some(Boolean);
      const skipExistingRead = freshOneShot && noKnownDetails;
      const existing = skipExistingRead ? [] : (await withSalesReadRetry(
        () => this.gateway.listAll('salesDetail'), 'sale_detail_list',
      )).filter((record) => strictLinkedRecordIds(record.fields?.[table.salesEntry]).includes(salesEntryRecordId));
      for (const id of input.knownRecordIds?.details || []) {
        if (!id || existing.some((record) => record.record_id === id)) continue;
        existing.push(await withSalesReadRetry(
          () => readSaleLinkedRecord(this.gateway, 'salesDetail', id, table.salesEntry, salesEntryRecordId),
          'sale_detail_by_id',
        ));
      }
      const used = new Set();
      const reserved = new Set((input.knownRecordIds?.details || []).filter(Boolean));
      const rows = expected.map((item, index) => {
        const knownId = input.knownRecordIds?.details?.[index];
        // ⚠️ 「实收金额」的比对必须认**「空对空」**（2026-10-11 方案甲）：
        //    她什么都没填时写进去的就是**空**，重试时"空 vs 空"要算**一致**，
        //    否则一次普通重试会被误判成「与当前草稿不一致，已停止重试」。
        const amountMatches = (record) => {
          const cell = textValue(record.fields?.[table.actualAmount]).trim();
          if (cell === '') return !item.amountKnown;
          return item.amountKnown && Number(cell) === item.actualAmount;
        };
        const match = existing.find((record) => !used.has(record.record_id) &&
          (knownId ? record.record_id === knownId : !reserved.has(record.record_id)) &&
          strictLinkedRecordIds(record.fields?.[table[item.linkField]]).includes(item.linkRecordId) &&
          // 尺码是单选关联：必须正好是这一条。
          (item.sizeRecordId
            ? singleLinked(record.fields?.[table.size], item.sizeRecordId)
            : strictLinkedRecordIds(record.fields?.[table.size]).length === 0) &&
          amountMatches(record));
        // ⚠️ 明细这一侧**不再比赠品**（2026-10-08）：那一列已被她删除，
        //   赠品现在是**整单一条**、比在销售主表上（见下面的 gift 段）。
        if (knownId && !match) throw new Error(`已记录的销售明细 ${knownId} 与当前草稿不一致，已停止重试`);
        if (match) {
          used.add(match.record_id);
        }
        return { item, recordId: match?.record_id || '', index };
      });
      if (existing.some((record) => !used.has(record.record_id))) {
        throw new Error('销售主表已有与当前草稿不一致的明细，已停止自动重试');
      }
      // ⭐ 赠品：一单一条，落在**销售主表那一行**（2026-10-08）。
      //   合并规则（按明细顺序 / 拆单个赠品 / 去重 / 用「、」连）见 `config/salesGift`。
      //   幂等/回读比对也从"明细的赠品列"改成"主表的赠品串"：
      //   主表已有非空、且与这次草稿算出来的**不同** ⇒ 判不一致、停止重试（草稿变了要能被识别）。
      const orderGift = mergeGiftTexts(expected.map((item) => item.gift));
      const orderAccessory = String(input.orderAccessory || '').trim();
      const orderAccessoryTotalCents = Number(input.orderAccessoryTotalCents || 0);
      const orderAccessoryAmount = Number((orderAccessoryTotalCents / 100).toFixed(2));
      const existingGift = textValue(entry?.fields?.[entryFields.gift]).trim();
      if (existingGift && existingGift !== orderGift && input.giftOverride !== true) {
        throw new Error('销售主表已记录的赠品与当前草稿不一致，已停止重试');
      }
      // ⚠️⚠️ 2026-10-12：这里**试过**"值没变就不写"（省掉那次空串 PATCH），**已回退**——
      //    理由（诚实纪律，逐条）：`salesGiftOnEntry` / `scanSaleAccessoryAndRemark` 有 **3 条**
      //    既有用例钉的正是"**这一列被写一次**（没有赠品 ⇒ 写空串）"这个行为；
      //    在生产表上"写空串"与"压根不写"肉眼一样，但**哨兵**把"这一列被写过"当成了语义。
      //    ⇒ 为了省 1 次 PATCH 去改别人 3 条哨兵，是**坏的交换**。要省它必须先与 Lead 对齐
      //      "赠品列被写过的痕迹算不算语义"。
      // 写空也要写（与 2026-10-08 之前的明细语义一致：没有赠品 ⇒ 这一列是**空串**）。
      //
      // ⭐⭐ 2026-10-16：**「总金额」**（业务负责人在生产「销售主表」新增的**货币/数字**列）——
      //   她的原话（逐字）：「我在销售主表里面加了一个货币字段，叫做「**总金额**」。
      //   这个就是用来记录我们「**一单多货**」时需要判断的**累计金额**，也是**它的写入地方**。」
      //
      // 【口径】**累计金额 = 该单所有明细行「实收金额」之和**。
      //   = 上面那个**既有的** `totalCents`（全仓只有这一个"每件实收合计"的算法 ⇒
      //     **不新写第二个** ✗）。它天然覆盖：逐行实收（她 2026-10-16「每一双都要填实收金额」）·
      //     券（行金额已被入口按"面值 − 结算款"调过 ⇒ 这里跟着走）· 少付（**不改差额**：
      //     差额仍是 `totalCents - paidCents` ⇒「总金额 − 收款合计 = 还差多少钱」自洽 ✓）。
      //
      // 【写在哪儿】与**赠品同一次 PATCH**（同一笔写库）⇒ **不新增一次请求** ✗。
      //   这一处 `_confirm` 是所有销售入账的唯一出口（群聊 / 扫码 / 工作台 / 一单多货
      //   都经 `v1PostingService.postSale` 或 `scanWriteService.submitSale` 走到这里）
      //   ⇒ 不需要第二条写入点（两处各写会漂移）。
      //
      // 🔴 【有行没填实收金额 ⇒ 一个字都不写】（那一格**留空**，**绝不写 0** ✗）：
      //   与 2026-10-11「方案甲」（空 = 不写这一列）以及下面 `amountsKnown` 的
      //   `no_known_total` 同一条口径 —— **累计不可知 ⇒ 不编**。写 0 会把"还没填"说成
      //   "这一单收了 0 元"，那是错账。
      //   ⚠️ 已知的行金额都 >= 0（上面：只有负数当场抛）⇒ `amountsKnown` 为真时
      //      `totalCents` 可以是 0（整单赠送/自用）—— 那是**显式 0**，要照写；
      //      "没填"仍由 `amountsKnown` 区分，不会把"没填"写成 0。
      //
      //   改前逐字：`const amountsKnown = expected.every((item) => item.amountKnown);`（只此一处，
      //     位置在下面「差额」那一段）；
      //   改后逐字：挪到**这里**（本段），下面那一处改成 `const amountsKnown = orderAmountsKnown;`
      //     —— 依据：同一个判断被两处用（总金额 / 差额），**只许有一个来源** ✓。
      const orderAmountsKnown = expected.every((item) => item.amountKnown);
      // ⭐⭐ 2026-10-18（第 4 步提速）：`oneShot` 这一跑**不在这儿写主表** ——
      //   总金额 / 赠品 / 写入状态由调用方在"库存批量扣成功 + 履约=已交付"之后
      //   用 `finalizeOneShot` **一次**写完（主表从 3~4 次 PATCH 收成 1 次）。
      //   ⚠️ 两处日志（written / skipped）也跟着挪到收口那一下，不再在这儿各打一条。
      if (!oneShot) {
        await this.gateway.update('salesEntry', salesEntryRecordId, {
          gift: orderGift,
          ...(String(input.remark || '').trim() ? { remark: String(input.remark).trim() } : {}),
          accessory: orderAccessory,
          accessoryAmount: orderAccessoryAmount,
          ...(orderAmountsKnown ? { totalAmount: totalCents / 100 } : {}),
        }, { correlation });
        if (orderAmountsKnown) {
          logInfo('sales.entry.total_amount.written', {
            sales_entry_record_id: salesEntryRecordId, total_amount: totalCents / 100, ...correlation,
          });
        } else {
          // 如实记一条（**不是**静默跳过）：有行没填实收金额 ⇒ 算不出累计 ⇒ 这一格留空。
          logWarn('sales.entry.total_amount.skipped', {
            sales_entry_record_id: salesEntryRecordId, reason: 'line_amount_missing', ...correlation,
          });
        }
      }
      detailPlan = rows.length;
      // ⭐ 2026-10-12：**销售明细ID** = `{销售单号}-{两位序号}`（业务负责人定的格式）。
      //    序号的来源 = **这一单已有的行**（`existing` 上面刚读过，零额外请求）⇒
      //    **按创建顺序往下排、绝不重排已有行**（后补的行接着排；那张单是售后单时，
      //    它的明细行关联的是**原主表** ⇒ 排号也接着原单来，不会从 -01 重来）。
      const saleOrderNo = (skipEntryRead
        ? suppliedOrderNo : textValue(entry?.fields?.[entryFields.orderNo])).trim();
      const detailIdState = createState(existing, table.detailId);
      if (!saleOrderNo) {
        logWarn('sales.detail_id.skipped', {
          sales_entry_record_id: salesEntryRecordId, reason: 'order_no_missing', ...correlation,
        });
      }
      // ⭐ 2026-10-18（提速 · 收集后批量写）：**明细一次性 batchCreate**，不再逐行 4 秒一次。
      //   · 有 `gateway.createBatch`（生产网关）⇒ 一批；没有（部分单测替身）⇒ 逐条兜底；
      //   · 返回与入参同序 ⇒ 按位置回填 recordId；`onRecordPersisted` 仍逐行回调（协议不变）。
      const detailPayloadOf = (row) => {
        const detailId = saleOrderNo
          ? nextId({ state: detailIdState, orderNo: saleOrderNo, kind: 'detail' }) : '';
        return {
          salesEntry: relation(salesEntryRecordId),
          ...(detailId ? { detailId } : {}),
          [row.item.linkField]: relation(row.item.linkRecordId),
          ...(row.item.sizeRecordId ? { size: relation(row.item.sizeRecordId) } : {}),
          ...(row.item.amountKnown ? { actualAmount: row.item.actualAmount } : {}),
          fulfillmentStatus: row.item.fulfillmentStatus,
          // ⭐ 2026-12-03：现货单录单即「已交付」⇒ 交付日 = 录单这一刻（与收付日同样写 epoch 毫秒）；
          //   预定单（未交付）不写，等工作台交付时再写。
          ...(row.item.fulfillmentStatus === '已交付' ? { deliveredAt: Date.now() } : {}),
          ...(row.item.tradeTypeRecordId ? { tradeType: relation(row.item.tradeTypeRecordId) } : {}),
        };
      };
      const pendingRows = rows.filter((row) => !row.recordId);
      detailsPersisted += rows.length - pendingRows.length;
      if (pendingRows.length) {
        const payloads = pendingRows.map(detailPayloadOf);
        let createdIds;
        // 只有"真的能批量"才批量：生产 V1BitableGateway 的 SDK client 有 batchCreate；
        // 单测里用真网关 + 桩 client 的（没有 batchCreate）⇒ 逐条兜底，行为保持原样。
        const canBatch = typeof this.gateway.createBatch === 'function'
          && (!this.gateway.client
            || typeof this.gateway.client?.bitable?.appTableRecord?.batchCreate === 'function');
        if (canBatch) {
          const created = await this.gateway.createBatch('salesDetail', payloads, { correlation });
          createdIds = (created || []).map((item) => item.recordId);
          if (createdIds.length !== payloads.length) {
            throw new Error(`batch_create_count_mismatch: expected ${payloads.length}, got ${createdIds.length}`);
          }
          detailsPersisted += createdIds.length;
        } else {
          createdIds = [];
          for (const payload of payloads) {
            // eslint-disable-next-line no-await-in-loop
            createdIds.push((await this.gateway.create('salesDetail', payload, { correlation })).recordId);
            detailsPersisted += 1;
          }
        }
        pendingRows.forEach((row, index) => { row.recordId = createdIds[index]; });
      }
      for (const row of rows) {
        await input.onRecordPersisted?.('details', row.index, row.recordId);
      }
      // 🔴 2026-10-18：主表「交易类型」列已删 ⇒ 不再写主表；交易类型保留在每条销售明细上。
      // 「货」这一维写完了（收款还没开始）：先落「已写入」，这样后面收款失败时
      // 她也能从表里一眼看出"明细是好的、坏在钱那一列"。
      // ⭐ 2026-10-18（第 4 步提速）：`oneShot` 不写 —— 写入状态留到**收口那一次**（连同总金额 / 赠品）。
      if (!oneShot) await this.status.write(salesEntryRecordId, { sales: WRITE.sales.done }, correlation);
      const detailRecordIds = rows.map((row) => row.recordId);
      // ⭐⭐ 2026-10-16（task-62 · 货/钱分离）：**「货」那一半到此为止** —— 见函数入口那段注释。
      //   🔴 这里**一个字都不写钱**，三个"为什么"（都是判据，不是偏好）：
      //     ① **不写那条【未收款】**：它是**钱的结论**（差额 = 累计 − 已收），
      //        此刻"已收"还没发生 ⇒ 现在写一条"本该由资金页决定"的差额，等资金页那一跑再算时会与实际不符；
      //        更要紧的是：收款那一半的幂等是**整表比对**（`PaymentService.recordInitialBatch`：
      //        "已有收款与当前销售草稿不一致，已停止自动重试"）⇒ 先写一条占位会把**资金页那一跑直接拦死** ✗；
      //     ② **不置「资金状态」**：它停在上面那次 `WRITE.funds.none`（未写入）——
      //        这正是她「资金页里没写 ⇒ 待补充」在表里的**如实**样子
      //        （⚠️ 往下游看：`isPosted(postedOf(...))` 只认「资金状态」⇒ 这一单在"钱写之前"
      //         不会出现在工作台订单列表 / 不参与补收款 —— 这是**有意**的，不是漏配）；
      //     ③ **不调 `progress.sync`**：它**只算不写**（见 `salesProgressService.sync` 的注释）
      //        ⇒ 这里调它等于白读两张整表；钱那一跑还会算一次 ⇒ 省这一次 ✓
      //        （⚠️ 它那条"累计收款不得超过实收"的校验在这里也不可能触发：本次已收 = 0）。
      //   ⚠️ 返回值：**既有三个键一个都不许少**（`sourceNo` / `detailRecordIds` /
      //      `paymentRecordIds` / `inventoryApplied`），另外如实带上 `fundsDeferred` 与
      //      `totalCents` —— 调用方据此知道"钱那一半还没写"（**不许猜** ✗）。
      if (fundsDeferred) {
        const goodsSourceNo = textValue(entry?.fields?.[entryFields.orderNo]) || salesEntryRecordId;
        logInfo('v1.sale.goods_posted', {
          sales_entry_record_id: salesEntryRecordId,
          order_no: goodsSourceNo,
          detail_count: detailRecordIds.length,
          total_cents: totalCents,
          payment_count: 0,
          step: 'goods',
          funds_deferred: true,
          ...correlation,
        });
        return {
          sourceNo: goodsSourceNo,
          detailRecordIds,
          paymentRecordIds: [],
          inventoryApplied: false,
          fundsDeferred: true,
          totalCents,
        };
      }
      // ⭐ **差额（分）** = 「每件实收合计 − 已收合计」—— 全仓**只有这一个**差额算法
      //   （整数分相减，落库时 ÷100 还原成元）。这里**不新写**一个 ✗。
      const outstandingCents = totalCents - paidCents;
      // ⭐⭐ 2026-10-16 晚（业务负责人**裁定** · 她亲口选的「A」，弹窗逐字确认过）：
      //   「**客户少付 ⇒ 自动记一条【未收款】（差额）**」
      //   例：货品 300、客户只付 100 ⇒ **系统自动**写一条【未收款 200】✓
      //   ⚠️ **改后逐字**：差额 > 0 ⇒ **自动补**那条【未收款】—— **不必等她明说欠** ✓
      //   ⚠️ **改前逐字**（老口径，已作废）✗：
      //      「未收款只在**她明说欠**时才补（业务负责人口径：「如果用户说欠多少钱，你再做欠款，
      //       用户又没说呀」）…… 后端不拿「成交 − 已收」的差额去猜是还价还是欠款：她说欠才算欠。」
      //   依据 = ① 她 2026-10-16 晚裁定 —— 我问的原话：
      //            「客户少付钱时…那 200 差额**要不要系统自动**写一条【未收款】？」
      //            ⇒ 她选「**A：自动记（差额⇒未收款）**」；
      //          ② 她 2026-10-16 晚**追加逐字**：「那个还是**群聊文字识别**的时候，
      //             **现在已经不需要，直接对比金额就可以了**」
      //             ⇒ 老口径（"她明说欠才算欠"）是**群聊文字识别那个时代**的产物，**已不需要** ✗；
      //               现在的口径 = **直接对比金额**（收款合计 vs 货品/应收合计）✓；
      //          ③ 她 2026-10-14 逐字：「**只要本次付的金额小于累计的，那么差额都是未收款，
      //             包括本次付款为 0**」；
      //          ④ 她 2026-10-14 逐字：「**去掉三个单选、按金额自动算**」
      //             （档位不再由她选 ⇒ 钱只能按差额算，没有"她明说欠"这个动作了）。
      //   ⚠️ 与 `config/saleSettlement.js` 的纯函数 `autoModeOf()` **同一套语义**
      //      （差额 = 累计 − 已收；**累计不可知 ⇒ 不编差额** ✗）。
      const owedStated = !(input.owed === undefined || input.owed === null
        || String(input.owed).trim() === '');
      // 她**明说**的欠款金额（AI 解析出来的）：新口径下它**只是交叉校验**，不再是唯一依据。
      //   · 「卖了 119，先给 100，还欠 19」→ owed=19，与差额一致 ⇒ 照旧补一条 19 ✓
      //   · 「卖 300、收到 100」（她没提欠）   → owed 空 ⇒ **自动**按差额补一条 200 ✓（本次改动）
      const statedOwedCents = owedStated ? cents(input.owed, '欠款金额') : 0;
      // 🔴 2026-10-11（方案甲）：**只要有明细没填「实收金额」，差额就算不出来** ⇒
      //    这时**不许**下"差额"的结论（宁可拦住 / 不挂，也不写一条金额算错的欠款）。
      //   ⚠️ 这个判断的**唯一来源**在上面（「总金额」那一段，`orderAmountsKnown`）——
      //     同一个事实不许算两遍（改前逐字：这里再写一遍 `expected.every(...)`）。
      const amountsKnown = orderAmountsKnown;
      if (statedOwedCents > 0 && !amountsKnown) {
        throw new Error('还有明细没填「实收金额」，算不出欠款差额；请先补上实收金额再确认');
      }
      if (statedOwedCents > 0 && statedOwedCents !== outstandingCents) {
        // 说出的欠款和「成交 − 已收」对不上：宁可拦下来人工核对，也不静默写一条错账。
        throw new Error('她说的欠款与「实收金额−已收金额」不一致，请核对后再确认');
      }
      // 差额 > 0 且明细金额都齐 ⇒ **自动**挂那条【未收款】（金额 = 差额，方式留空、
      // 状态 = 表里既有的「未收款」—— 形状由 `PaymentService.recordInitialBatch` 决定）。
      //   ⚠️ 明细金额不齐 ⇒ **不编**差额（与 `autoModeOf()` 的 `no_known_total` 同一口径 ✓）。
      const owedCents = statedOwedCents > 0
        ? statedOwedCents
        : (amountsKnown ? outstandingCents : 0);
      const expectedPayments = owedCents > 0
        ? [...payments, { amount: outstandingCents / 100, status: '未收款' }] : payments;
      const paymentRecordIds = await this.payments.recordInitialBatch(salesEntryRecordId, expectedPayments, {
        knownRecordIds: input.knownRecordIds?.payments,
        onRecordPersisted: (index, id) => input.onRecordPersisted?.('payments', index, id),
        correlation,
      });
      const accessoryRows = Array.isArray(input.orderAccessoryRows) ? input.orderAccessoryRows : [];
      if (accessoryRows.length) {
        // 配品销售行必须挂在本单已有的 S交易明细上；一张单多条时取第一条（业务负责人 2026-12-06 确认）。
        const paymentRecordId = String(paymentRecordIds?.[0] || '').trim();
        if (!paymentRecordId) {
          logWarn('sales.accessory_sale.skipped', {
            sales_entry_record_id: salesEntryRecordId, reason: 'no_payment_record',
          });
        } else {
          const accessorySales = this.accessorySales || createAccessorySaleOrderService({
            gateway: this.gateway,
            orderNoCache: createAccessoryOrderNoCache({ gateway: this.gateway }),
          });
          const written = await accessorySales.createDetailsForExistingSale({
            paymentRecordId,
            items: accessoryRows,
            operatorOpenId: input.operatorOpenId,
            correlation,
          });
          if (!written.ok) {
            throw new Error(`配品销售写入失败：${written.code || written.error || 'unknown'}`);
          }
          logInfo('sales.accessory_sale.written', {
            sales_entry_record_id: salesEntryRecordId,
            payment_record_id: paymentRecordId,
            order_no: written.orderNo || '',
            count: written.details?.length || 0,
            reused: written.reused === true,
          });
        }
      }
      financialRecorded = true;
      // ⭐⭐ 2026-10-18（第 4 步提速）：`oneShot` 这一跑**不在这儿收口** ——
      //   写入状态 / 进度都留给"库存批量扣 + 履约=已交付"之后那**一次** `finalizeOneShot`：
      //   · 不写 `status.write(funds done)`：旧四列已删 ⇒ 它也是同一个「写入状态」列，
      //     在这儿写一次、5 行后再写一次 = 白打两次 PATCH（线上各 ≈ 2–3 秒）；
      //   · 不调 `progress.sync`：它**只算不写**，却要整表读明细 + 收款（≈ 4–8 秒），
      //     而这一跑的下游（成功页 / 收口）一个字都用不到它的返回值。
      //   ⚠️ 两处日志（written / skipped）也跟着挪到收口那一下，不再在这儿各打一条。
      if (!oneShot) {
        // 「钱」这一维写完了。⚠️ 这正是 6 处闸门判据读的那一列：
        // 闸门认的是**两代字面量**（旧「已入账」/ 新「已写入」），见 config/salesStatusDimensions。
        await this.status.write(salesEntryRecordId, { funds: WRITE.funds.done }, correlation);
        // ⭐ 2026-10-18：钱 + 明细都写成功 ⇒ 先写「成功」；后续进度/库存失败会覆盖成部分失败。
        await this.status.writeFinal?.(salesEntryRecordId, WRITE.writeStatus.done, correlation);
        await this.progress.sync(salesEntryRecordId, { detailRecordIds, paymentRecordIds });
      }
      // ⭐⭐ 2026-10-12（提速）：**不再"写完再读一遍主表"** —— 单号在 `_confirm` 开头就已经读到
      //    （上面那次 `get('salesEntry')` 的 `entry`），而这一段里**没有任何一步会改单号**
      //    （只写状态维度 / 赠品 / 交易类型 / 明细 / 收款）。
      //    ⇒ 直接用它，少打一次 `get:salesEntry`；`sourceNo`（给她的单号）的取值口径**逐字不变**
      //      （读不到照旧回落到 `salesEntryRecordId`）。
      //    ⭐ 2026-10-18（第 4 步）：`freshOneShot` 那一跑没读主表 ⇒ 单号用调用方给的（同一个号 ✓）。
      const sourceNo = suppliedOrderNo
        || textValue(entry?.fields?.[entryFields.orderNo]) || salesEntryRecordId;
      // ⚠️ 这条日志只回答【落表这一步】做了什么，**不是**"整单扣没扣库存"。
      //    2026-10-07 的真实误判：有人把 `inventory_applied: false` 读成了"整单没扣库存"，
      //    其实库存在**交付那一步**（SalesDeliveryService）才扣，而且那单已经扣了。
      //    ⇒ 字段名一律带**范围**（`inventory_applied_by_this_step`），并写明**下一步做什么**
      //      （`inventory_planned` / `inventory_step`）。库存真扣完时的**正向证据**是
      //      `sales.inventory.applied`（见 salesDeliveryService），不要拿这条当日志判据。
      //    ⭐ 2026-10-18（第 4 步）：`oneShot` 的"落表完成"要到收口那一次才算 ⇒ 这里不打，
      //       由 `finalizeOneShot` 用同一个事件名（`v1.sale.posted`）＋ `step: 'one_shot_finalize'` 打。
      if (!oneShot) {
        logInfo('v1.sale.posted', { sales_entry_record_id: salesEntryRecordId, detail_count: detailRecordIds.length,
          payment_count: paymentRecordIds.length, step: 'posting', inventory_applied_by_this_step: false,
          inventory_planned: true, inventory_step: 'after_delivery', ...correlation });
      }
      // 返回值里的 inventoryApplied 与上面那条日志**逐字同义**：本步不动库存。
      return {
        sourceNo,
        detailRecordIds,
        paymentRecordIds,
        inventoryApplied: false,
        // ⭐ 2026-10-18（第 4 步）：一次跑**如实**回传"收口还没做"的三样事实 ——
        //   调用方必须拿它们（而不是再读一次表）去写那一次收口。
        ...(oneShot ? {
          oneShot: true,
          totalCents,
          orderAmountsKnown,
          giftText: orderGift,
          accessoryText: orderAccessory,
          accessoryTotalCents: orderAccessoryTotalCents,
          // 收口该写的那几个语义键（来自写计划配置；调用方按它取字段，不散写）。
          finalizeFields: TABLE_FIELDS.salesEntry.final,
        } : {}),
      };
    } catch (error) {
      error.saleRecordsWritten = financialRecorded;
      // 失败时把两个维度写到**它能被看懂的那一档**：
      //   · 销售状态：没开始写 = 未写入；写了但没写全 = 部分写入；全写上了 = 已写入；一条都没成 = 写入失败
      //   · 资金状态：收款明细全部记上了 = 已写入；否则 = 写入失败（这一维的值域里没有"部分"）
      const salesStatus = detailPlan === 0 ? WRITE.sales.none
        : detailsPersisted === 0 ? WRITE.sales.failed
          : detailsPersisted >= detailPlan ? WRITE.sales.done : WRITE.sales.partial;
      // ⭐ 2026-10-18：旧四列已删 ⇒ 失败收口统一写「写入状态」。
      //   已经落过钱/部分数据 ⇒ 部分失败；一个字都没成 ⇒ 失败。
      await this.status.writeFinal?.(salesEntryRecordId,
        financialRecorded || detailsPersisted > 0 ? WRITE.writeStatus.partial : WRITE.writeStatus.failed,
        correlation);
      // ⚠️ 2026-10-09：这里原来会把失败的**人话**回填进「失败原因」列（她照着改就能重试）。
      //    那一列被业务负责人从生产表删掉了 ⇒ **写入点随列一起删**（见
      //    `config/v1BitableSchema.salesEntry` 段）。失败的可见落点现在是：
      //      · 状态维度（上面那次 `status.write`：写入失败 / 部分写入）；
      //      · 日志 `v1.sale.post_failed`（一条都没成）/ `v1.sale.sync_pending`（明细已写、
      //        后续同步待恢复，带 `error.message`）；
      //      · 她在群里看到的卡片 / 文案（那条链路一个字没动）。
      logError(financialRecorded ? 'v1.sale.sync_pending' : 'v1.sale.post_failed', {
        sales_entry_record_id: salesEntryRecordId, error: error.message, ...correlation,
      });
      throw error;
    }
  }

  /**
   * ⭐⭐ 2026-10-18（第 4 步提速）：**一次收口** —— 总金额 ＋ 赠品 ＋ 写入状态**同一次 update**。
   * 实现在 `services/sales/oneShotWrite.js`（Lead 的文件大小门禁：老文件净增 ≤100 行）；
   * 这里只保留**唯一入口**（调用方仍只认识 `SalesOrderService.finalizeOneShot` ✓）。
   *
   * 🔴 **不吞错**：这是"成功判据"本身 —— 写不上就抛，调用方（扫码写服务）会如实回失败页。
   */
  async finalizeOneShot(input = {}, options = {}) {
    return finalizeSalesEntryOnce(this.gateway, input, options);
  }
}

module.exports = { SalesOrderService };
