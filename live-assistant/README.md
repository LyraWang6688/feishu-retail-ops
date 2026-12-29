# live-assistant · 抖音直播私密提示助手

独立小服务（零第三方依赖，Node 原生 http），只读本地快照与已回填的观众档案，给主播/中控看**私密提示**：
评论进来的瞬间按 `secUid` 匹配观众档案 → 解析本次需求 → 从当季未下架商品里选 2–3 款有货候选 → 生成建议话术。
**不自动发公屏**，不查飞书，不写飞书；发不发、发什么由主播自己决定。

## 端口与进程（与零售后端隔离）

- 独立 PM2 进程 `live-assistant`，配置见 [`ecosystem.config.cjs`](ecosystem.config.cjs)（不写进 `server/ecosystem.config.js`）。
- 监听 `127.0.0.1:8789`，由 Nginx `https://api.bamamei.online/live/` 反代（片段：[`server/ops/nginx/allowlist-api.conf`](../server/ops/nginx/allowlist-api.conf)）。
- 工作台入口：一级 tab「营销」→ 卡片「评论助手」→ `GET /api/workbench/live-assistant/open`（工作台飞书登录闸门）→ 302 到提示页。
- 提示页地址与 token 只在服务器 `.env`（`LIVE_ASSISTANT_HINT_URL`、`LIVE_VIEW_TOKEN`），**不进前端静态配置**。

## 目录

```text
live-assistant/
  src/config.js      # 配置 / .env 读取（token 只从环境读）
  src/snapshot.js    # 商品可售快照（从 server/data/mirror/product.json 生成）
  src/data.js        # 观众档案 + 历史评论知识库（只按 secUid 认人）
  src/events.js      # 评论事件归一化、msgId 去重、events.jsonl 落盘
  src/rules.js       # 确定性需求解析 + 选货过滤 + 提示话术
  src/server.js      # HTTP：/health /hint /api/hints /api/stream /api/events
  public/hint.html   # 手机优先私密提示页（SSE + 轮询兜底 + 复制话术）
  scripts/replay-offline.cjs  # 离线回放验证（不连直播/飞书）
  test/              # node --test（23 条）
```

`data/` 不进 git（`.gitignore`）：`audience.json`（63 位有 secUid 的观众档案）、`comments.json`（8 场 608 条评论流水种子）、`mirror/product.json`（从服务器镜像复制的商品数据，本地开发用）、`events.jsonl`（实时事件）、`productSnapshot.json`（物化快照）。

## 商品可售快照（业务负责人 2026-12-29 定稿）

- 只收 `货品信息.当季 = 是` 且 `下架 = false` 的货品；镜像里复选框未勾选会存成 `null`，因此判定是 **`下架 !== true`**（用 `=== false` 会几乎筛空）。
- 字段固定：`product_id / 货号 / 编号 / 品类 / 类别 / 颜色 / 单价 / 主推人群 / 主推场景 / 核心卖点 / 库存说明 / 快照更新时间`。
- `库存说明` 直接取 `货品信息.库存情况`（公式输出，如 `36×1｜38×1｜40×2`，门盒+样品合并计数）；空串转 `无库存`。
- 不再有 `可售尺码` / `样品尺码` / `是否下架` / `当季` 字段；商品身份只用 `product_id`（货品 record_id），货号/编号只做展示与话术。
- 2026-12-29 12:41 镜像：总 732，当季 435，当季未下架 **434**（男 228 / 女 206；1 条缺单价不进推荐，2 条缺品类）。

## 运行

```bash
cd live-assistant
cp .env.example .env    # 改 LIVE_INGEST_TOKEN / LIVE_VIEW_TOKEN（openssl rand -hex 32），权限 600
node src/server.js      # 默认 127.0.0.1:8789
node --test test/*.test.js
node scripts/replay-offline.cjs
```

本地打开：`http://127.0.0.1:8789/hint?token=<LIVE_VIEW_TOKEN>`（手机优先；同一 URL 电脑也能开）。

## 接口约定

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/health` | 无 | 快照条数/更新时间、档案数、事件数、SSE 连接数 |
| GET | `/hint?token=...` | `LIVE_VIEW_TOKEN` | 手机优先私密提示页 |
| GET | `/api/hints?token=...&limit=30` | `LIVE_VIEW_TOKEN` | 最近提示 JSON（不含主播回复） |
| GET | `/api/stream?token=...` | `LIVE_VIEW_TOKEN` | SSE：`event: hint` 实时推送新提示，20s 心跳 |
| POST | `/api/events` | `X-Live-Token` | 采集器 1.3 推送评论；CORS 只允许 `https://eos.douyin.com` |

`POST /api/events` 请求体：

```json
{"events":[{"msgId":"平台消息ID","userId":"secUid","nickname":"昵称","content":"评论内容","time":1798519280724,"roomId":"房间号","src":"im_list"}]}
```

- 单次最多 200 条，响应 `{ok, accepted, deduped, anchors, ignored}`；`msgId` 重复不再落盘；缺 `msgId` 用 `fallback:<sha256 前 20 位>` 兜底。
- 也兼容 `u/c/t` 简写与 `secUid/nickname/content` 字段；`time` 支持毫秒时间戳 / `YYYY-MM-DD HH:mm:ss`（按上海时间）/ ISO。
- 主播账号 secUid 的回复只存档，不生成提示（默认内置两个主播账号，可用 `LIVE_ANCHOR_SEC_UIDS` 覆盖）。
- 采集器 1.3 **目前只写浏览器 localStorage，尚未改为推送本服务**（下一步）。

## 规则边界（先跑通）

- 认人只认 `secUid`，没 `secUid` 的评论不匹配档案、身份标记「仅昵称」并提醒别当老客。
- 能硬筛：尺码（解析 `库存说明` 的 `尺码×数量`，数量 > 0 才算有货）、类别、款式/品类词、预算上限、场景/卖点标签；候选全部来自快照，价格/库存原样回显，不编造。
- 商品库没有的款式词（如马丁靴 / 皮鞋 / 板鞋 / 羊毛靴 / 长筒靴）直接说没有对应货品，请主播确认，不硬凑；没有具体选货条件（如「主播好」）也不乱推。
- 离线回放（12/26 建档案、回放 12/27–12/28 共 107 条有 secUid 的观众评论）：有候选 23 条/69 个候选，无具体条件 72 条，款式/标签库缺失 12 条；价格/库存/类别/尺码/预算硬约束违反 **0**。认人方面前一天见过的只有 1 条，说明跨天重合度低、档案冷启动。详见 [`docs/offline-replay-report.md`](docs/offline-replay-report.md)。

## 服务器端常驻 EOS 中控台（eos-collector，可选）

让采集器 1.3.1 跑在**服务器的无头 Chromium** 里，Mac 可以关机；代码：

- `eos-browser/bridge.cjs`：用 Playwright 启动持久化浏览器（profile 在 `data/eos-profile`），打开 `https://eos.douyin.com/livesite/live/current`，在任何页面脚本之前注入 `data/eos-collector.v1.3.1.user.js`（1.3.1 采集脚本，含 `LIVE_INGEST_TOKEN`，只存服务器、权限 600、不入 git）。
- `ecosystem.eos.config.cjs`：独立 PM2 进程 `eos-collector`（与 `live-assistant`、零售后端互不影响）。
- 状态写到 `data/eos-bridge-status.json`（`state`: `idle` 未开播 / `live` 直播中 / `needs_login` 登录失效，带 `version`/`badge`/`push`）。未开播时每 20 秒刷新页面，等待开播自动进入直播中控台；直播中不刷新页面；检测到登录失效只记状态，不自动登录。
- **首次登录必须人工扫码 + 身份验证（短信/刷脸）**，登录态保存在服务器 `data/eos-profile`；过期需重新扫码。不要在另一台电脑登录同一个 EOS 中控台，避免互踢。

启动（登录态准备好之后）：

```bash
cd /opt/box2bitable/live-assistant
pm2 start ecosystem.eos.config.cjs    # 进程名 eos-collector
pm2 save
cat data/eos-bridge-status.json        # 看 state/version/badge
```

可选环境变量：`PLAYWRIGHT_MODULE`（默认 `/opt/box2bitable/server/node_modules/@playwright/test`）、`EOS_CHROME`（Chromium 可执行文件）、`EOS_PROFILE`、`EOS_COLLECTOR`。

## 服务器启动/更新（需业务负责人当次明确批准后才执行）

```bash
cd /opt/box2bitable
git pull --ff-only origin main
cd live-assistant
# 首次：准备 .env（600）和 data/ 种子（audience.json / comments.json / mirror 由服务器已有镜像）
pm2 start ecosystem.config.cjs
pm2 save
curl -sS http://127.0.0.1:8789/health
curl -sS https://api.bamamei.online/live/health
```

更新：`pm2 startOrReload /opt/box2bitable/live-assistant/ecosystem.config.cjs --update-env`。

提醒：采集器 1.3 仍必须运行在登录了 EOS 中控台的浏览器里；服务器常驻只保证提示服务与页面不依赖本机，开播时中控台电脑不能关/休眠。
