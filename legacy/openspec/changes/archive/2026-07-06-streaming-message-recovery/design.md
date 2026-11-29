## Context

`OCodeController` 鸿蒙端已经接入了 opencode web 的 SSE 事件流(`OpenCodeCore.startSse` + `handleSseChunk` + `dispatchSseEvent`),事件类型完整覆盖 `server.connected` / `session.status` / `session.idle` / `message.updated` / `message.part.updated` / `message.part.delta` / `text.delta` / `permission.*`。但消费侧 `ChatPage.handleSseEvent` 仅维护一个 `streamingMessageId`,遇到以下场景就失效:

- **新 message 切换**:`message.updated` 携带新的 `info.id` 时,代码 `if (msgId && this.streamingMessageId !== msgId)` 会更新 `streamingMessageId` 并清空 `streamingContent`,导致上一条 message 的内容被丢弃。
- **同时多段并行**:opencode 在一次用户回合内可能先推"思考"再推"工具调用"再推"草稿回复"再推"最终回复",而前端只有一个 ID 槽位,只能"串行"渲染。
- **HTTP 一次性收尾**:`sendMessagePersistent` 回调在 `session.idle` 之前到达,`response` 会被无脑插入 `messages`,但 `formatMessage(response)` 拼出的内容可能与 SSE 已经在堆的中间卡片重复/覆盖。
- **占位误删**:`finalizeStreamingMessage` 的 `m.id !== this.streamingMessageId` 过滤条件会把"非当前流式 ID 但合理存在"的占位卡片删除。
- **SSE 默认关闭**:`OpenCodeCore.SSE_ENABLED = false`,即使用户停留在会话页也只能等 HTTP 一次性回调。

本变更要打通"opencode web 推送 → 多个 messageID → 多张卡片"的真实链路,实现"思考中"占位、每条 message 独立占位与完成、HTTP 兜底/补齐、占位误删修复、少量关键日志。

## Goals / Non-Goals

**Goals:**
- 发送消息后立刻看到"思考中"占位,后端每完成一段就插入新卡片并实时刷新文本。
- 多个 assistant message 并行存在,互不覆盖。
- HTTP 响应到达时按"是否已交付"决定兜底或补齐,不重复插入。
- `session.idle` 兜底关闭所有 loading,清掉前端"思考中"占位。
- SSE 失败时优雅降级到 HTTP 一次性回调路径。

**Non-Goals:**
- 不实现消息编辑/重发/分支(超出本变更范围)。
- 不实现 message 级别的事件回放(只保证"实时+收尾"两条主路径)。
- 不重构 `OpenCodeApiClient` 后端调用;沿用现有 `sendMessagePersistent`。
- 不实现后端协议适配(以 opencode web 当前事件类型为准)。
- 不新增 AboutPage 开关或第二套流式状态容器;后续确需配置时再复用 `OpenCodeCore` preferences。

## Decisions

### 1. 用 `messages` 作为唯一流式状态源
**决定**:`ChatPage` 不新增 `streamingById`、`pendingPlaceholderIds`、`sseDeliveredAny`。新增小 helper 按 `messageID` 在 `messages` 中查找、插入、更新 assistant 卡片。
**理由**:`messages` 已经是渲染源,再加 Map 会产生双写和收口判定分叉。按 id upsert 列表即可解决"单 streamingMessageId 覆盖上一条"的问题。
**备选**:
- `Map<messageID, StreamState>`:可工作,但与 `messages` 重复保存 content/loading/role。
- 把 SSE 事件下沉到 `OpenCodeCore` 内聚成 `MessageStreamController`:改动面大,本变更优先解决 ChatPage 侧的渲染问题。

### 2. 占位卡片由 SSE 事件驱动创建
**决定**:`message.updated` 携带 `info.id` 时:
- 若 `role=assistant` 且 `messages` 已有该 id → 刷新 `isLoading` / `timestamp`,必要时用 `ChatViewModel.formatMessage(info)` 补齐内容。
- 若 `role=assistant` 且 `messages` 没有该 id → 优先替换当前 `loading-${ts}` 占位,否则在末尾插入新卡片。
- 若 `role=user` → 默认忽略;当前用户消息已由前端即时插入,HTTP/history 收口会清掉临时 `user-${ts}`。
**理由**:opencode 后端对 assistant 思考段、tool 段、最终回复都是 `message.updated` 触发的;user 回执不需要成为本变更的状态来源。
**备选**:
- 在 `sendMessage` 时由前端预占位 "思考中" 卡片:已有,继续保留作为兜底,被 SSE 接管后会被替换或忽略。

### 3. text.delta / message.part.delta 走同一追加函数
**决定**:抽 `appendDeltaToMessage(messageID: string, delta: string)`,`text.delta` 与 `message.part.delta(part.type='text')` 都调它,逻辑:
- 若 `messages` 没有该 id,先插入一张 assistant loading 卡片,避免 delta 先到时丢内容。
- `content += delta` 后 `this.setMessages([...this.messages])`。
**理由**:两个事件类型语义等价,合并可减少重复代码;`messages` 数组整体赋新引用即可触发 UI 更新。
**备选**:
- 各自独立处理:导致逻辑分叉,后续要补 `message.part.updated` 时容易遗漏。

### 4. HTTP 响应兜底/补齐的判定
**决定**:`sendMessage` 插入 `user-${ts}` 前记录 `turnStartIndex = this.messages.length`;`sendMessagePersistent` 回调里只检查 `messages.slice(turnStartIndex)` 是否已有非 `loading-` 的 assistant 卡片:
- 若无 → 视为 SSE 未交付,直接把 `response` 作为单条 assistant 卡片插入,`isLoading=false`。
- 若有 → 跳过响应体;若现有 `loadHistoryPage(beforeCursor, 'asc')` 返回了新消息,仅追加 `id` 不在 `messages` 中的条目。
- 任意情况下,清掉本次 `loading-${ts}` 与 `user-${ts}` 临时占位。
**理由**:当前代码已经有 HTTP 完成后的历史刷新路径;用本轮列表切片 + id 去重比新增 `sseDeliveredAny` 和 `time.created` 分支更短,且不会被历史 assistant 消息误判。

### 5. `finalizeStreamingMessage` 仅清 loading 占位、不动真实卡片
**决定**:把现有 `m.id !== this.streamingMessageId` 的过滤改为:当 `loading-` 占位之后已有真实 assistant SSE 卡片时,只删除该 `loading-` 占位;同时把所有 assistant loading 卡片置为 `false`。
**理由**:占位 id 命名空间与真实 id 不冲突,可安全用前缀判断;不需要额外 Set 记录。

### 6. SSE 默认开启,不新增用户开关
**决定**:`OpenCodeCore.SSE_ENABLED = true`(默认),沿用现有 `startSse` / `stopSse` / `requestInStream`。
**理由**:HarmonyOS 侧传输层已经是正确路径;SSE 失败不影响 HTTP 请求收口。新增 AboutPage 开关会多动设置页、EntryAbility、持久化,当前没有必要。
**备选**:
- 增加 AboutPage 开关:等真实环境证明需要用户手动关闭 SSE 时再加,并复用 `OpenCodeCore` preferences。

### 7. 性能:`scrollToBottom` 限频
**决定**:`appendDeltaToMessage` 内仅在 `messages.length` 变化时 `scrollToBottom`;纯 delta 追加不滚动,避免每次 SSE 事件都强制滚动造成卡顿。
**理由**:opencode web 在快速模型下可达每秒上百次 `text.delta`,全量滚动会与打字体验冲突。
**备选**:
- 用 `requestAnimationFrame` 节流:ArkTS 没有 RAF 原语,`setTimeout(_, 16)` 近似实现,但与 `onScroll` 事件冲突,会卡顿。

## Risks / Trade-offs

- [R1: 同一 messageID 在 SSE 断线重连后收到重复 delta] → 没有服务端事件序号时不做猜测去重;只按 id upsert message,delta 仍按协议顺序累加。
- [R2: `session.idle` 提前到达,后续 SSE 消息仍到达] → `appendDeltaToMessage` 可重新创建/更新对应 message,不会依赖已清空的外部 Map。
- [R3: 旧"非 SSE 路径"(HTTP 一次性)的兼容] → 不删除,若没有 SSE assistant 卡片,`sendMessagePersistent` 仍插入 HTTP 响应。

## Migration Plan

1. 提交 `OpenCodeCore.SSE_ENABLED` 改为 `true`。
2. 提交 `ChatPage` 重构(`messages` upsert + `appendDeltaToMessage`),与 `sendMessagePersistent` 回调的兜底/补齐逻辑。
3. 验证流程:发送一条带工具调用的消息,确认中间 3~5 条卡片依次出现并实时刷新;发送一条简单消息,确认 HTTP 兜底路径仍可用。
4. 回滚:把 `OpenCodeCore.SSE_ENABLED` 改回 `false`;不需要数据迁移。

## Open Questions

- `message.part.updated`(`part.type` 不一定是 text,可能是 tool / reasoning / step-start / step-finish)是否需要在本变更中可视化?目前 `ChatViewModel.formatMessage` 已经能渲染这些 part,但 SSE 没有逐 part 的 delta,只能整段刷新。**建议本变更先按 messageID 更新 message content,不细化 part**;后续若要做"工具调用实时进度"再补 `message.part.updated`。
- `permission.updated` 触发的"工具审批"提示,本变更不重构,但要确认 `pendingPermission` 不会因流式更新被打断。已确认:`PendingPermission` 在 ChatPage 顶层 state,与 `messages` 独立。
- `text.delta` 与 `message.part.delta` 哪个更优先?目前实现里 `text.delta` 先到,但不同版本 opencode web 可能只推其中一个。本变更在 `appendDeltaToMessage` 内统一处理,无需分优先级。
