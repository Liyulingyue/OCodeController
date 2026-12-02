# OpenCode 后端 API 契约（PWA 客户端开发依据）

> ⚠️ **2026-11 协议大版本**：上游 opencode 完成仓库重构（`packages/opencode` 拆分为
> `cli`/`core`/`server`/`protocol`/`schema` 等），HTTP 协议升级为 **v2**：
> 全部端点迁至 **`/api/` 前缀**，服务器改由 **`opencode serve`** 启动（`opencode web` 已删除），
> 且**鉴权强制**。本地参考源码：`references/opencode/`（dev 分支）。
>
> PWA 采用**双协议适配**（`src/api/protocol.ts` + `clientV1.ts` + `clientV2.ts`）：
> 按后端 URL 运行时探测，旧部署不受影响。本文档以 v2 为主契约，v1 列于附录 A。

## 协议探测（`src/api/protocol.ts`）

1. `GET /api/info` → 200 / 401 / 403 / **503（启动中）** 任意响应 ⇒ **v2**（404 除外）
2. 404 或无响应 → `GET /global/health` → 非 404 ⇒ **v1**
3. 两者皆网络错误 ⇒ 后端不可达
结果按 URL 缓存（`detectionCache`）。后端表单「测试连通」会展示探测结果。

## 一、启动与鉴权（v2）

- 启动：`opencode serve [--hostname H] [--port P] [--cors ORIGIN]`；`--port` 缺省从 4096 起自动递增。
  API 与 Web UI **同端口**（非 `/api/*` 路径返回 SPA）。
- 鉴权：HTTP Basic，**用户名固定 `opencode`**；密码来自 `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD`，
  **未设置时服务端随机生成并打印 `server password <pw>`** —— 即 v2 永远要求鉴权，未带凭据一律 401。
- CORS：默认仅允许 localhost/127.0.0.1 等本地来源；PWA 从其它源访问时必须
  `opencode serve --cors https://<pwa-origin>`。
- 新增 pairing 会话 cookie（`opencode_session_<port>`），浏览器场景可选，PWA 不依赖。

## 二、通用约定（v2）

- **响应信封**：单资源 `{data}`；带位置列表 `{location: {directory}, data}`；分页列表 `{data, cursor: {previous?, next?}}`。
  **不再有裸数组**。
- **错误体**：`{_tag, message, ...}`（Effect TaggedError），HTTP 状态码语义化（401/400/404/409 SessionBusy/503）。
- **位置传参**：query 用 deepObject `location[directory]=<path>`；POST body 用 `location: {directory}`；
  **会话级路由不需要**（中间件按会话自身 location 解析）。
- **变更类端点返回 204**（DELETE /api/session/:id 等），不要解析 JSON。
- 超时：普通 10s；wait/prompt 等长操作 60s+；SSE 无超时。

## 三、端点清单（v2）

| 方法 | 路径 | 用途 | 备注 |
|---|---|---|---|
| GET | `/api/info` | 连通/握手 | `{version, pid, hostname?, urls, paths}`；启动期 503+retry-after |
| GET | `/api/session` | 列会话 | query: limit(默认50)/order/search/cursor/**parentID**；`directory` 现为**过滤器**非位置；响应 `{data:[…], cursor}` |
| GET | `/api/session?parentID=<id>` | **列子会话** | agent 派生的子代理会话（v2 特性），带 `agent`、`outcome` 字段 |
| GET | `/api/model` | 模型列表 | `{location, data: Model.Info[]}`；`Model.Info` 含 `id`/`modelID`/`providerID` |
| GET | `/api/model/default` | 默认模型 | `{location, data: Model.Info \| null}` |
| POST | `/api/session` | 建会话 | body `{title?, model?, location: {directory}, permissions?...}` → `{data}` |
| POST | `/api/session/:id/model` | 改会话模型 | body `{model: {providerID, id}}` → **204** |
| PATCH | `/api/session/:id` | 改会话 | |
| DELETE | `/api/session/:id` | 删会话 | → 204 |
| GET | `/api/session/:id/message` | 消息（分页） | query limit(1–200 默认50)/order(默认desc)/cursor；**cursor 与 order 不可同传**；恒为 `{data, cursor}` |
| POST | `/api/session/:id/prompt` | **发送（非阻塞）** | body `{text, files?, agents?, skills?, delivery?}`；**无 model 字段**（模型在会话级）；返回入队回执 |
| POST | `/api/experimental/session/:id/wait` | **等待本轮结束** | 阻塞至空闲（空闲时立即返回）；与 prompt 配对使用 |
| POST | `/api/session/:id/interrupt` | 中断 | 可选 `?resume=`；`{interrupted}` |
| GET | `/api/session/:id/permission` | 待审批列表 | `{data: Permission.Request[]}`；`Request = {id("per…"), sessionID, action, resources[], message?}` |
| POST | `/api/session/:id/permission/:requestID/reply` | 审批 | body `{decision: 'once'\|'always'\|'reject', message?}` → 204 |
| GET | `/api/event` | SSE | 见下节；可选 `types=` 过滤 |
| GET | `/api/fs/find` | 模糊搜索 | query `location[directory]=`、`query`、`type`(file\|directory)、`limit` → `{location, data:[{path,type}]}`，**path 相对 location** |
| GET | `/api/fs/list` | 列目录 | query `location[directory]=`、`path?`（相对或绝对）→ `{location, data:[{path,type}]}` |
| GET | `/api/fs/read/<path>` | 读文件 | **原始字节**（ETag/Range），非 JSON |
| GET | `/openapi.json` | 机器可读契约 | 服务端实时提供，可用于校验客户端 |

**发送一条消息的完整流程（v2）**：
`POST /api/session/:id/prompt {text}` → `POST /api/experimental/session/:id/wait`（长超时）
→ `GET /api/session/:id/message`（重拉）→ 按 id 差量合并展示。
SSE `session.text.delta` 负责过程中的渐进渲染。

> ⚠️ **远程会话必须在发送前就存在**：SSE 只能针对已存在的会话订阅。若等到首次发送时才创建会话，
> 订阅会晚于生成开始，**流式增量全部丢失**（只剩阻塞等待）。PWA 的做法是进入聊天页即创建远程会话。

**模型引用**：payload 中 `Model.Ref = {providerID, id}`（旧 `modelID` 改名 `id`）。
应用层保存的 `provider/model` 字符串与 `Model.Ref.parse` 格式一致。

### ⚠️ 分页 cursor 的方向语义（易踩坑）

cursor 是 base64url 的 `{id, order, direction}`，`direction` 相对 **`order`** 解释：

| 首页 order | `cursor.next` 指向 | `cursor.previous` 指向 |
|---|---|---|
| `asc`（最老在前） | 更**新** | 更**旧** |
| `desc`（最新在前） | 更**旧** | 更**更新** |

- 要"加载更早的历史"：用 **desc 首页 + 跟 `cursor.next`**。
- **cursor 与 order 不可同传**（服务端返回 400 `InvalidCursorError`），跟 cursor 时不要再带 order。
- 服务端**在末尾仍会返回一个 cursor**（跟它会得到空数组），因此"是否到底"要靠**返回页是否为空**判断，
  不能只看 cursor 是否存在。

> v1 协议方向相反（`previous` 指向更旧），故客户端在适配层归一化为 `MessagePage.olderCursor`，
> 页面层不感知差异（见 `src/api/clientV1.ts` / `clientV2.ts`）。

## 四、SSE（`GET /api/event`）

帧格式：`data: {json}\n\n`（无 event: 行）；**心跳是 SSE 注释 `: heartbeat`（15s），不是事件**。
所有事件信封：`{id, created, type, data: {...}, location?, durable?}`；流是易失的，慢消费者会被断开（需重连）。

| type | data 关键字段 | 归一化后（AppSseEvent） |
|---|---|---|
| `server.connected` | `{stream}` | connected |
| `session.status` | `{sessionID, status:{type:'idle'\|'busy'\|'retry',...}}` | status(working) / idle |
| `session.idle`（已废弃，仍在发） | `{sessionID}` | idle |
| `session.execution.started` | `{sessionID}` | status(working=true) |
| `session.execution.succeeded` / `.failed` / `.interrupted` | `{sessionID}` | status(working=false) |
| `session.retry.scheduled` | `{sessionID}` | status(working=true) |
| `session.text.started` / `.ended` | `{sessionID, assistantMessageID}` | stream-start / stream-end |
| `session.text.delta` | `{sessionID, assistantMessageID, ordinal, delta}` | delta(channel=text) |
| `session.reasoning.started` / `.ended` | `{sessionID, assistantMessageID}` | stream-start / stream-end (reasoning) |
| `session.reasoning.delta` | `{sessionID, assistantMessageID, ordinal, delta}` | delta(channel=reasoning) |
| `session.tool.input.delta` / `session.tool.progress` | `{sessionID, ...}` | v1 暂不消费 |
| `permission.asked` | `{id, sessionID, action, resources[], save?}` | permission（事件已带 ID，可直接用） |
| `permission.replied` | `{sessionID, requestID, reply}` | permission-replied（关闭本地审批面板） |

> 💡 **SSE 可以按类型订阅**：`GET /api/event?types=a&types=b`（**数组参数必须重复传**，逗号分隔无效）。
> 客户端只订阅自己消费的类型，省掉类型噪声（`session.instructions.updated` 带大 blob、
> `project.updated`、`session.step.*`、`session.inbox.*`、`session.usage.*` 等）。
> 但**服务端不支持按会话过滤**——其它会话的事件也会下发，这部分流量无法避免。

> 💡 **实测结论（对真实 v2.4.3 服务端）**：
> - **耗时主要在思考阶段**（`session.reasoning.delta`），正文往往只有一两个 delta。
>   不处理 reasoning 流 → 表现为十几秒"思考中…"后文字突然出现（这正是 legacy 的"卡住"观感）。
> - `session.status` **并非总会触发**；`session.execution.*` 才是可靠的工作状态信号。
> - 事件流**跨所有 location** 下发，不按目录过滤（无需传 location 参数）。
> - 服务端会返回**无内容的 assistant 消息**（如仅含空文本），渲染层需过滤以免出现空气泡。
> - 流是**易失的**：慢消费者会被断开，且**断线期间的事件会丢失**。重连后需用权威消息补齐
>   （客户端的 `resync` 事件）。
> - ⚠️ `permission.asked` **实测携带 `id`/`action`/`resources`**（与上游 schema 描述的"事件不含 id"不符，
>   以实测为准）→ 客户端可直接使用，无需再拉一次待审批列表；`permission.replied` 用于在
>   **其它设备已回复**时关闭本地审批面板。

## 五、账户服务器 API（Bearer JWT，7 天有效）

未变：`POST /api/auth/login`（form-urlencoded）/`register`/`GET /api/auth/me`/`POST /api/auth/redeem`/
`GET|PUT /api/sync`（PUT 客户端权威全量替换；GET 拉 取 merge-add-only）。
账户服务器地址由用户在「我的」页填写（`auth.serverUrl`，默认空；该地址同时充当 opencode 反代出口）。

后端配置新增可选字段 `alias`（用户内唯一，字母/数字/`-`/`_`，≤32 字符）：
登记到服务端后可用 `/oc/<alias>/…` 访问——反代按账户 JWT（`Authorization: Bearer`）
识别用户、查 `backend_configs(user_id, alias)` 并注入登记的 opencode 凭据。
客户端的 Bearer 令牌不会转发给 opencode。未带令牌的请求 → 401。

---

## 附录 A：v1 协议（旧版 opencode，`opencode web --port` 启动）

Basic Auth 可选（用户名缺省 `opencode`）；目录经 `?directory=`（encodeURIComponent）传递；
列表可能返回裸数组或 `{items, cursor}`；发送为阻塞 POST，完成后返回完整 assistant 消息。

| 方法 | 路径 | 备注 |
|---|---|---|
| GET | `/global/health` | 连通测试 |
| GET | `/experimental/session` | 列会话 |
| GET | `/provider` | `{all, default, connected}`，按 connected 过滤 |
| POST/DELETE | `/session?directory=` | 建删会话 |
| GET/POST | `/session/{id}/message?directory=&limit&order&cursor` | 历史/阻塞发送（body `{parts:[{type:'text',text}], model:{providerID,modelID}}`） |
| POST | `/session/{id}/abort?directory=` | 停止 |
| POST | `/session/{id}/permissions/{requestID}?directory=` | body `{response: decision}`（注意 v2 改叫 decision） |
| GET | `/event?directory=` | 事件：`server.heartbeat` 是事件、`text.delta`（`messageID` 字段）、`message.part.delta`、`permission.updated`（**带 id**） |
| GET | `/find/file?query=&type=directory` / `/file?path=` | 目录补全 |

v1 分页 cursor：base64url(`{id,time,order,direction}`)，`+→-`、`/→_`、去 `=`。

## 反面清单（legacy 踩过的坑 + 本轮新坑，禁止复刻）

1. ❌ 手写 base64 循环 —— 用 TextEncoder + btoa（`util.ts`）。
2. ❌ 全局单槽 pendingMessage —— 换会话误 abort 上一会话。
3. ❌ 所有会话消息存一个 JSON blob —— IndexedDB 按 sessionId 分存。
4. ❌ `Date.now()` 当 ID —— `crypto.randomUUID()`。
5. ❌ 写死协议路径 —— 两代协议并存，必须经适配层。
6. ⚠️ v2 下别把 `cursor` 和 `order` 一起传（服务端拒绝）。
7. ⚠️ v2 审批 body 键是 `decision` 不是 `response`；事件里没有请求 ID。
8. ⚠️ **v2 分页要用 `cursor.next` 加载更早**（direction 相对 order 定义），v1 用 `previous` —— 走适配层归一化。
9. ⚠️ **SSE 订阅必须在远程会话创建之后**；会话不能等到首次发送才创建，否则丢流式增量。
10. ⚠️ 明文存储 token —— localStorage 是 PWA 现实约束，文档标注风险即可。
