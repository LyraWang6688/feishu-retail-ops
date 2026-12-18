const path = require('path');
const dotenv = require('dotenv');

// ⚠️ .env 必须在**任何业务模块之前**加载。这是顺序约束，不是代码风格。
//
// 踩过的坑（2026-10-06 线上事故）：schema 里
// `tableId: getEnv('FEISHU_V1_SIZE_TABLE_ID')` 是**模块级对象字面量**里的求值——
// require 那一刻取一次，之后就永不重算（同一份 schema 里只有 appToken 写成了 getter，
// 所以只有它不受影响）。一旦某个 service 在 dotenv 之前被 require，
// 那条 require 链上的 schema 就在**空环境**里定了稿：没有硬编码兜底的表
// （「尺码管理」「其他配品」）永久拿到空串，请求打到 `.../tables//records`，
// 飞书回 404 `404 page not found`；其余表有默认值、照常工作，
// 于是现象看起来只是"某一个功能坏了"，极难定位。
//
// 因此：require('dotenv') 本身放最前面没问题，但 **dotenv.config(...) 必须排在
// 所有业务 require 之前**。以后往下面加 require 时，不要再挪到这一行上面去。
//
// quiet 是为日志契约服务的：dotenv 从 17 起默认会往 stdout 打一行
// "injected env (N) from .env"。本服务的日志是结构化 JSON（utils/logger.js），
// 任何非 JSON 行都会污染日志流，让"按行解析 / 按 bitable.record.* 事件过滤"
// 的排查方式失效。在 dotenv 16 上该选项会被忽略，所以这行可以先落地，
// 等依赖升到 18 时才真正生效。
dotenv.config({ path: path.join(__dirname, '../../.env'), quiet: true });

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const crypto = require('node:crypto');
const { logError, logInfo, logWarn } = require('./utils/logger');
const { uploadDir } = require('./utils/upload');
const { startUploadCleanup } = require('./utils/uploadCleanup');
// ⭐ 2026-10-28：原来这里还 import 两条**群推送**的调度件 ——
//   · `SecondDeliveryService` + `startSecondDeliveryReminder`（「第二次交付」每日 9 点成交提醒卡片）
//   · `PendingDealPushService` + `resolvePendingDealPushConfig`（每天 9 点待处理单推送）
//   业务负责人的现行口径：「**9 点群推送不再需要**」＋「现在没有群聊入口，也没有旧卡片」⇒
//   两条定时推送**整体删除**（服务、配置、卡片渲染器一起删；这里不再起任何群推送定时器）。
//   ⭐ 2026-10-28 追加：业务负责人选择「只删『待办还有 N 条』，采购/退货/告警群发保留」⇒
//   `samplePendingNotice` 也已删除；标签二维码只认「创建」事件，**不再有兜底巡检定时任务**。
//   采购申请/退货图片仍走 `PurchaseWebhookService`/`purchaseReturnImageWiring`，不受影响。
const { startShanghaiDailyScheduler } = require('./utils/shanghaiDailyScheduler');
const { V1BitableGateway } = require('./services/v1BitableGateway');
const { warmProductSearchSnapshot } = require('./services/productSearchSnapshot');
const { warmConfigCaches } = require('./services/configCacheWarmup');
// ⭐ 2026-11-08：抖音团购券「待平台结算 → 已收款」——按日期对平（14:00 上海）。
const { createVoucherSettlementConfig } = require('./config/voucherSettlement');
const { createVoucherSettlementService } = require('./services/voucherSettlementService');
const { PaymentService } = require('./services/paymentService');
const { createDefaultNotificationService } = require('./services/notificationService');
const { createAttendanceReminderService } = require('./services/attendanceReminderService');
const { ATTENDANCE_REMINDER } = require('./config/attendanceReminder');
const { createLaikeClient } = require('./services/douyin');
// 扫码页的挂载点（`/r`）与它的配置：**与二维码里的 URL 同源**
// （`config/tagQrCode.js` 的 `scanUrl.recordIdTemplate` = `https://hm.bamamei.online/r/{recordId}`）。
const { SCAN_PAGE } = require('./config/scanPage');
const { SECURITY } = require('./config/security');
const { createOriginGuard, createRateLimit } = require('./middleware/security');

const app = express();

// ⭐ 埋点第 3 刀：观测告警（默认**关**；`OBSERVABILITY_ALERTS_ENABLED=true` 才挂监听器）。
//   判定在 `services/alertMonitor.js`（纯内存、三条规则），发送在 `services/alertNotifier.js`。
//   只读日志、绝不改动业务行为；监听器内部异常在 logger 里已被吞掉。
{
  const { OBSERVABILITY_ALERTS } = require('./config/alerts');
  if (OBSERVABILITY_ALERTS.enabled) {
    const { addLogListener, logInfo: info } = require('./utils/logger');
    const { createAlertMonitor } = require('./services/alertMonitor');
    const { createAlertNotifier } = require('./services/alertNotifier');
    const monitor = createAlertMonitor({ notify: createAlertNotifier() });
    addLogListener((record) => { monitor.record(record); });
    info('observability.alerts.enabled', { max_per_window: OBSERVABILITY_ALERTS.maxPerWindow });
  }
}
const port = process.env.PORT || 3000;
const workbenchPath = path.join(__dirname, '../public/workbench');

// Middleware
if (process.env.ENABLE_CORS === 'true') {
  app.use(cors());
}
// 请求体上限：**必须显式设**。
// express.json() 默认只有 100kb，超了会**直接 413 把整个请求拒掉**——
// 对飞书事件回调来说，这意味着「事件根本没进来」，而飞书侧以为推送成功了，
// 于是业务**静默消失**（违反"不静默失败"这条红线）。
// 线上确实出现过 `request entity too large` on POST /api/lark/events。
// 飞书事件本身不大，但**加密后的密文**、以及批量 record_changed（一次可带几十条 action）
// 都会明显变大，所以给到 2mb（足够宽松，同时仍是一个明确的上限）。
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
// ⭐ 2026-10-26：兼容 multipart/form-data（线上扫码页提交进度脚本用 fetch+FormData 时会发这种）。
//   以前只挂了 urlencoded/json ⇒ multipart 的 body 解析为空 ⇒ 页面报「这一页没带上要做什么」。
//   扫码表单没有文件；multer 只解析文本字段并合并进 req.body，不改其它 Content-Type 的行为。
app.use(multer().none());
// ⭐ 埋点第 4 刀：5 条链路请求耗时（只对 config/timing.js 登记的路径打点，其余零多余日志）
app.use(require('./utils/requestTiming').requestTiming());
app.use((req, res, next) => {
  const requestId = String(req.get('x-request-id') || crypto.randomUUID());
  req.requestId = requestId;
  res.set('x-request-id', requestId);
  const startedAt = Date.now();
  res.on('finish', () => {
    logInfo('http.request.completed', {
      request_id: requestId,
      method: req.method,
      path: req.path,
      status_code: res.statusCode,
      duration_ms: Date.now() - startedAt,
      // ⭐⭐ 2026-10-13（Lead 核日志时发现）：原来**查询参数整个丢了** ✗ ⇒ 数不出"她切了几次领域/点了哪个批次"。
      // 🔴 **只有键名、没有值** ✗（`?from=` / `?batch=` 的值可能含编号/批次号，不进日志 ✓）。
      query_keys: Object.keys(req.query || {}),
    });
  });
  next();
});
// 埋点收尾刀：每个请求一个 trace_id + 入口维度（角色由身份中间件随后补）
app.use(require('./utils/traceMiddleware').traceMiddleware());

// Feishu callbacks do not carry the project's x-api-key, so mount the verified
// Lark event endpoint before the generic /api authentication middleware.
app.use('/api/lark/events', createRateLimit({ max: SECURITY.rateLimit.eventMax, name: 'lark_events' }),
  require('./routes/larkEvents').createLarkEventsRouter());
// Feishu web-app OAuth routes are mounted before generic /api authentication.
app.use('/api/auth/feishu', require('./routes/feishuWebAuth').createFeishuWebAuthRouter());
// ⭐ 2026-10-11（业务负责人：手机点打印 ⇒ 店里那台 Windows 电脑执行打印）：
//   两条新入口（电脑侧的小助手没有浏览器会话，走独立设备令牌）：
//     · 手机侧 `/api/workbench/label-print/*` —— 提交打印 / 看在线状态；沿用**工作台那一道**
//       飞书身份闸门（`routes/labelPrintQueue.js` import 复用 `requireWorkbenchAccess`，没新开鉴权）；
//     · 电脑侧 `/api/label-print/*` —— 独立**设备令牌**（`x-label-print-token`）+ **SSE 长连接**。
//   ⚠️ 手机侧**必须先于**下面那条 `/api/workbench` 挂载（否则请求先过一遍工作台 router）；
//   ⚠️ 两条共用**同一个队列实例**（`services/labelPrintQueueRuntime.js` 的单例）——
//      不然手机会把任务排进一个"小助手永远看不到"的队列里。
app.use('/api/workbench/label-print', require('./routes/labelPrintQueue').createLabelPrintQueueRouter());
app.use('/api/workbench/sales-voucher', require('./routes/salesVoucherPrint').createSalesVoucherPrintRouter());
app.use('/api/label-print', require('./routes/labelPrintDevice').createLabelPrintDeviceRouter());
// ⭐ 2026-11-17：销售资金页 / 验收提交后的「是否打印」轻页（一次性令牌；不要求登录）。
//   ⚠️ 令牌是一次性的能力凭证：URL 不可猜、默认 15 分钟过期；不在页面里裸露货品列表之外的东西。
app.use('/print-prompt', require('./routes/printPrompt').createPrintPromptRouter());
// The workbench uses Feishu web sessions; its query and follow-up endpoints
// never expose the service credentials to the browser.
app.use('/api/workbench', require('./routes/workbench').createWorkbenchRouter({ gateway: new V1BitableGateway() }));
// 通用「多表关联」字段捷径的只读解析接口（FaaS 字段捷径用独立 token，不走工作台会话）。
app.use('/api/field-shortcuts', require('./routes/fieldShortcutResolver').createFieldShortcutResolverRouter({ gateway: new V1BitableGateway() }));
// ⭐ 2026-11-11：`label-print.html` 只允许带 `?scan=1` 的扫码打印入口；
// 不带参数的旧链接不再渲染空白页（直接 404）。扫描功能本身不变。
app.get('/workbench/label-print.html', (req, res, next) => {
  if (String(req.query.scan || '') === '1') return next();
  return res.status(404).type('text/plain').send('Not Found');
});
app.use('/workbench', express.static(workbenchPath, { index: 'index.html' }));
// Feishu web apps commonly open the configured homepage as "/".
app.get('/', (req, res) => res.sendFile(path.join(workbenchPath, 'index.html')));

// 扫码页（标签二维码里的 `https://hm.bamamei.online/r/{recordId}`）：标签二维码指向的就是这一条
//（挂载点 `SCAN_PAGE.route.recordBasePath` = `/r`，路径段在 router 里）。
// ⚠️ 刻意**不挂在 `/api/*` 下面**：浏览器直接打开页面，不能要求自定义请求头；
//    而扫码的人是手机浏览器**直接打开页面**的，没有那个头 ⇒ 挂过去必被挡。
// ⚠️ 准入用的是**工作台同一道飞书身份闸门**（`routes/workbench.js` 导出的
//    `requireWorkbenchAccess`，与 `/api/workbench/*` 是**同一个函数**），
//    不是新开的一套：认证没启用 503 / 未登录 302 去登录 / 白名单外 403。
// ⭐ 2026-10-08：`GET` 仍然**只读**（第一版：查库存）；**写入口**是同一条路径上的 `POST`
//    （销售建单 / 补货报单），实现全在 `services/scanWriteService.js` ——
//    它只调**既有业务层**（销售入账 / 采购申请发布），入口参数在 `config/scanWrite.js`。
// ⭐⭐ 2026-10-12（治根）：扫码页只保留**一个** router 实例 / 一个挂载点。
//
//   `/r/{记录ID}` = **唯一入口**（她：「用它**不变的记录 ID**」）—— 改颜色/类别/任何字段都不影响。
//   ⛔ `/s/{编号}` 旧入口已于 **2026-11-11 删除**（编号是**会变的快照**，旧贴纸已按她口径重打）。
//
//   🔴 **只能有一个实例**：`createScanPageRouter()` 每次调用都会新建一套
//      写服务（`scanWriteService`）与它内部**按录单人串行的队列**；建两个实例 =
//      **两条串行队列** ⇒ 她连点两次就可能在两条队列上各跑一遍 ⇒ **幂等可靠性直接破**。
// ⭐ 2026-10-14：启动时预热「实时库存」快照（用**已有实例**，不新建 ✓ 见 services/scanPageService.js）
const { createScanProductPerformanceService } = require('./services/scanProductPerformanceService');
const scanProductPerformanceService = createScanProductPerformanceService({ gateway: new V1BitableGateway() });
const scanPageRouter = require('./routes/scanPage').createScanPageRouter({ performanceService: scanProductPerformanceService });
const groupScanPageRouter = require('./routes/groupScanPage').createGroupScanPageRouter({ performanceService: scanProductPerformanceService });
app.use(
  SCAN_PAGE.route.recordBasePath,
  createOriginGuard(),
  createRateLimit({ max: SECURITY.rateLimit.scanMax, name: 'scan_page' }),
  scanPageRouter,
);
app.use(
  SCAN_PAGE.route.groupBasePath,
  createOriginGuard(),
  groupScanPageRouter,
);

// Health check route. Also answers "服务器上跑的是哪一版"——部署时由 deploy_run.sh
// 写入版本号与 commit，否则回落到 package.json 的版本。
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    version: process.env.APP_VERSION || require('../package.json').version || 'unknown',
    commit: process.env.APP_COMMIT || '',
    deployed_at: process.env.APP_DEPLOYED_AT || '',
    timestamp: new Date().toISOString(),
  });
});

// Routes
// Legacy WeChat was retired on 2026-10-01: the frozen router and the
// miniprogram that drove it are gone, so no switch re-enables them.
//
// ⚠️ 2026-11-14（#51）：**全局 API_KEY 中间件已删除** —— 它挂在所有 router 之后，
//    实际只保护"未注册路径"（等于死代码）；而且浏览器入口本来就不能带自定义头。
//    现行鉴权：飞书事件=cryptographic 验签；工作台/扫码页=飞书身份会话；
//    扫码页写请求=来源校验 + IP 限流（middleware/security.js）。

// Error handling middleware
app.use((err, req, res, next) => {
  logError('http.unhandled_error', {
    method: req.method,
    path: req.path,
    request_id: req.requestId,
    error: err.message,
    stack: err.stack,
  });
  const isUploadError = err && (err.name === 'MulterError' || /仅支持上传|Unexpected field/i.test(String(err.message || '')));
  if (isUploadError) {
    return res.status(400).json({ success: false, error: err.message || '上传参数错误' });
  }
  return res.status(500).json({ success: false, error: 'Internal Server Error' });
});

if (require.main === module) {
  const ttlMs = Number(process.env.UPLOAD_TTL_MS || 24 * 60 * 60 * 1000);
  const intervalMs = Number(process.env.UPLOAD_CLEAN_INTERVAL_MS || 60 * 60 * 1000);
  if (Number.isFinite(ttlMs) && ttlMs > 0 && Number.isFinite(intervalMs) && intervalMs > 0) {
    startUploadCleanup({ dir: uploadDir, ttlMs, intervalMs });
  }
  // ⛔ 2026-10-28：`samplePendingNotice`（待办还有 N 条 → 采购群）已按业务负责人口径删除。
  //   保留的群发只有采购申请/退货图片与告警，不在这里调度。
  // ── 抖音团购券「待平台结算 → 已收款」（业务负责人 2026-11-08 口径）────────────
  //    · 按日期汇总：我方「创建日」待结算合计 === 平台账单（bill_date=创建日, amount.goods）
  //      === 平台提现（withdraw_time 在「创建日+5」那天）——**一分不差**才改；
  //    · 差 1 分也不改，只在运营群报差异；跑的时间 14:00（`VOUCHER_SETTLEMENT_HOUR`）。
  const voucherSettlement = createVoucherSettlementConfig();
  if (voucherSettlement.enabled) {
    const voucherGateway = new V1BitableGateway();
    // 2026-12-15：群通知链路已删除；团购券结算只做结算，不再发群消息。
    const voucherSettlementService = createVoucherSettlementService({
      gateway: voucherGateway,
      payments: new PaymentService({ gateway: voucherGateway }),
      laike: createLaikeClient(),
      config: voucherSettlement,
    });
    startShanghaiDailyScheduler({
      run: async () => {
        const summary = await voucherSettlementService.run();
        if (!summary.settledCount && !summary.mismatchCount && !summary.failedCount) return;
        logInfo('voucher.settlement.tick', {
          today: summary.today, settled: summary.settledCount, mismatch: summary.mismatchCount,
        });
      },
      eventPrefix: 'voucher.settlement',
      hour: voucherSettlement.hour,
      intervalMs: voucherSettlement.intervalMs,
    });
  } else {
    logInfo('voucher.settlement.disabled', { env: 'VOUCHER_SETTLEMENT_ENABLED' });
  }

  // 2026-11-27：18:00 后仍未打下班卡 → 私聊提醒本人（每天一次）。
  // ⚠️ 18:00 只是提醒阈值：不写结束时间，也不代表默认 18:00 下班。
  if (ATTENDANCE_REMINDER.enabled) {
    const attendanceReminder = createAttendanceReminderService({
      gateway: new V1BitableGateway(),
      notifications: createDefaultNotificationService(),
      config: ATTENDANCE_REMINDER,
    });
    startShanghaiDailyScheduler({
      run: () => attendanceReminder.run(),
      eventPrefix: 'attendance.clock_out_reminder',
      hour: ATTENDANCE_REMINDER.hour,
      intervalMs: ATTENDANCE_REMINDER.intervalMs,
    });
  }

  // 2026-12-14：天气记录（Open-Meteo → 「天气记录」表）每日 00:10 后写昨天。
  try {
    const { WEATHER } = require('./config/weather');
    if (String(process.env.WEATHER_SYNC_ENABLED || 'true') !== 'false') {
      const { createWeatherService } = require('./services/weatherService');
      const weatherService = createWeatherService({ gateway: new V1BitableGateway() });
      startShanghaiDailyScheduler({
        run: () => weatherService.dailyRun(),
        eventPrefix: 'weather.sync',
        hour: WEATHER.hour,
        intervalMs: WEATHER.intervalMs,
      });
    }
  } catch (error) {
    logWarn('weather.sync.start_failed', { error: String(error?.message || error).slice(0, 200) });
  }

  // ⭐ 2026-11-08（#948）：统一异步任务启动收尾 —— **补发**上一次进程里没发出去的失败通知
  //   （落成 failed 但通知失败/进程退出的）。后台跑、不阻塞启动；异常只 warn（统一层不许把服务搞挂）。
  //   ⚠️ 刻意 require 在 `if (require.main === module)` 内：单测加载 app.js 时**不触发**任何真发送。
  setImmediate(() => {
    require('./services/asyncJobRuntime').startAsyncJobService()
      // #1210：进程重启/部署后补做"已成功但还没建打印任务"的打印意图（后台、异常只 warn）。
      .then(() => require('./services/inventoryPrintIntentRuntime').recoverInventoryPrintIntents())
      // 库存成功后下架：进程重启/部署后补做“已成功还没执行”的下架意图。
      .then(() => require('./services/stockDelistIntentRuntime').recoverStockDelistIntents())
      // 2026-12-18：验收后飞书公式列（库存键 / recordID）慢算时，pending 落盘、后台继续补刷。
      .then(() => require('./services/mirror/liveInventoryMirrorPending').startLiveInventoryMirrorRefreshRuntime())
      .catch((error) => logWarn('async_job.start.failed', { error: String(error?.message || error) }));
  });

  // 只监听回环地址：公网一律走 Nginx。
  //
  // 原来写的是 app.listen(port)，那会绑到 0.0.0.0（所有网卡）——等于把 Express
  // 直接暴露在公网，绕过 Nginx 的 TLS 与过滤。实测从公网 nc 该端口 TCP 握手成功。
  // Nginx 本来就是转发到 127.0.0.1:port，所以改成回环不影响任何入口。
  const host = String(process.env.HOST || '127.0.0.1').trim() || '127.0.0.1';
  const server = app.listen(port, host, () => {
    logInfo('server.started', { port, host });
    // ⭐ 销售取号预热：进程重启后的第一次提交不再等一次销售主表校准；
    //   与首次 next 共用 single-flight，失败只 warn、不挡启动。
    setTimeout(() => {
      const { getSharedSalesOrderNoCache } = require('./services/salesOrderNoCache');
      getSharedSalesOrderNoCache({ gateway: new V1BitableGateway() }).warmup()
        .then((state) => logInfo('sales_order_no.warm.done', { date: state.date, last_seq: state.lastSeq }))
        .catch((error) => logInfo('sales_order_no.warm.skipped', { error: String(error?.message || error).slice(0, 200) }));
    }, 500).unref?.();
    // ⭐ 货品搜索快照预热：第一单搜索不用等整表；失败只 warn，不挡启动。
    setTimeout(() => {
      warmProductSearchSnapshot({ gateway: new V1BitableGateway() })
        .then((count) => logInfo('product_search.snapshot.warm.done', { rows: count }))
        .catch((error) => logInfo('product_search.snapshot.warm.skipped', { error: error.message }));
    }, 0).unref?.();
    // ⭐ 配置表缓存预热：部署/重启后「货品完善」等页面首次打开直接命中缓存。
    //   与上面快照错开 1 秒，避免启动瞬间同时打多张飞书表；失败只 warn。
    setTimeout(() => {
      warmConfigCaches({ gateway: new V1BitableGateway() })
        .catch((error) => logInfo('config_cache.warm.skipped', { error: error.message }));
    }, 1000).unref?.();
    // 本地镜像（2026-12-13）：额度恢复后自动建全量；之后每日校对。失败只 warn、不挡启动。
    setTimeout(() => {
      const { startMirrorSyncScheduler } = require('./services/mirror/scheduler');
      startMirrorSyncScheduler({ readGateway: new V1BitableGateway({ mirrorBypass: true }) });
    }, 2000).unref?.();
  });

  // #50（2026-11-14）：SIGTERM/SIGINT 优雅退出 + 未处理异常兜底。
  //   只在**真启动**时注册（单测加载 app.js 不挂任何 process 监听器）。
  //   drain：统一异步 job 收尾；超时也退出，不卡部署。
  const { installGracefulShutdown, installProcessGuards } = require('./services/processLifecycle');
  const { stopAsyncJobService } = require('./services/asyncJobRuntime');
  const shutdown = installGracefulShutdown({
    server,
    drains: [() => stopAsyncJobService({ timeoutMs: 10000 })],
    timeoutMs: Number(process.env.APP_SHUTDOWN_TIMEOUT_MS || 10000),
  });
  installProcessGuards({ onFatal: () => shutdown('uncaughtException', 1) });

  // #1203：异步 job 终态文件保留期清理（同一条日常节奏；失败只 warn）。
  const { cleanupAsyncJobService } = require('./services/asyncJobRuntime');
  const cleanupJobs = () => cleanupAsyncJobService()
    .catch((error) => logWarn('async_job.cleanup.failed', { error: String(error?.message || error).slice(0, 200) }));
  setTimeout(cleanupJobs, 6000).unref?.();
  setInterval(cleanupJobs, 24 * 60 * 60 * 1000).unref?.();
}

module.exports = app;