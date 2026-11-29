## 1. 状态结构收缩

- [x] 1.1 移除 `ChatPage` 对单一 `streamingMessageId` / `streamingContent` 的依赖;不新增 `streamingById`、`pendingPlaceholderIds`、`sseDeliveredAny`。
- [x] 1.2 新增最小 helper:`findMessageIndex(messageID: string): number`、`hasTurnSseAssistant(turnStartIndex: number): boolean`、`removeTemporarySendPlaceholders(userMsgId: string, loadingId: string): void`。
- [x] 1.3 新增 `upsertAssistantMessage(messageID: string, content: string, isLoading: boolean): void`,内部只更新 `messages` 并调用 `setMessages([...this.messages])`。
- [x] 1.4 确认 `OpenCodeCore.dispatchSseEvent` 已把原始 `SseEvent` 透传给 `ChatPage`,不改传输层。

## 2. SSE 消费重构

- [x] 2.1 重写 `handleSseEvent`:`message.updated(role=assistant)` 按 `info.id` upsert `messages`;`role=user` 默认忽略。
- [x] 2.2 抽 `appendDeltaToMessage(messageID: string, delta: string)`,`text.delta` 与 `message.part.delta(part.type='text')` 都调它;若 message 不存在则先创建 assistant loading 卡片。
- [x] 2.3 `message.updated` 入口处理 `info.finish`:非空时把对应 message 的 `isLoading=false`。
- [x] 2.4 `session.idle` 入口:把所有 assistant `isLoading=true` 置 `false`;若本轮已有真实 assistant SSE 卡片,删除遗留 `loading-` 占位。
- [x] 2.5 处理 `message.part.updated(part.type='text')`:按完整 part 文本 upsert 当前 message,避免只推完整 part 的回复停留在"思考中"。
- [x] 2.6 `session.status(type='idle')` 也作为收口兜底,避免漏收 `session.idle` 时页面仍停留在 loading。

## 3. 渲染层适配

- [x] 3.1 确认 `buildMessageItem` 对 `isLoading=true` 的 assistant message 已能显示"思考中"分支;若已支持则不改。
- [x] 3.2 `ForEach` / `LazyForEach` key 继续使用 `msg.id`;本变更不做 user id 替换。
- [x] 3.3 `appendDeltaToMessage` 内的 `scrollToBottom` 仅在新增 message 或当前已在底部时调用;纯 delta 不强制滚动。
- [x] 3.4 `DisplayMessageDataSource` 对同 id 消息的 content / loading 更新调用 `onDataChange(index)`,避免 `LazyForEach` 复用旧行导致一直显示"思考中"。

## 4. sendMessage 与 HTTP 收口

- [x] 4.1 保留 `sendMessage` 现有 `user-${ts}` 与 `loading-${ts}` 临时卡片。
- [x] 4.2 在插入 `user-${ts}` 前记录 `turnStartIndex = this.messages.length`;改造 `core.sendMessagePersistent` 回调时只用 `messages.slice(turnStartIndex)` 判定本轮是否已有 SSE assistant。
- [x] 4.3 回调内先删除本次 `userMsgId` / `loadingId` 临时卡片。
- [x] 4.4 若本轮已有非 `loading-` 的 assistant SSE 卡片,跳过 HTTP 响应体;若 `loadHistoryPage(beforeCursor, 'asc')` 返回新消息,仅追加 id 不存在的条目。
- [x] 4.5 若本轮没有 SSE assistant 卡片,按旧逻辑插入 HTTP 响应。
- [x] 4.6 错误路径(error)保持现有行为:删除临时占位,显示错误卡片。
- [x] 4.7 HTTP 收口历史刷新命中同 id 空 SSE 卡片时,用历史内容替换本地 loading 卡片;POST 响应无可渲染内容时主动拉最新历史。

## 5. finalizeStreamingMessage 修复

- [x] 5.1 删除 `m.id !== this.streamingMessageId` 过滤。
- [x] 5.2 收尾时只删除本轮已有真实 assistant SSE 卡片之前/旁边的 `loading-` 临时 assistant 占位,不得因为历史 assistant 消息删除当前兜底占位。
- [x] 5.3 `aboutToDisappear` 仅停止 SSE 和保存草稿,不需要清空额外流式状态。

## 6. SSE 默认启用

- [x] 6.1 `OpenCodeCore.SSE_ENABLED` 改为 `true`。
- [x] 6.2 不改 `AboutPage.ets` / `EntryAbility.ets`;不新增用户开关。
- [x] 6.3 校验 SSE 请求失败时 HTTP 路径仍会收口并展示最终回复。
- [x] 6.4 `startSse` 对同项目已有连接直接复用,避免发送时销毁/重建 SSE 导致事件竞争。

## 7. 可观测性

- [x] 7.1 在 `message.updated` 创建/完成、`session.idle`、错误路径打 `console.info`。
- [x] 7.2 `text.delta` / `message.part.delta` 只保留 debug 级长度日志,不打印完整文本。

## 8. 验证

- [ ] 8.1 发送一条"请调用一个工具并回复"的指令,确认中间出现多张 assistant 卡片(思考/工具/草稿/最终),每张实时刷新,顺序与 opencode web 推送一致。
- [ ] 8.2 发送一条"直接回答"的简单指令,确认单条卡片正常显示,且不会出现"重复插入"。
- [ ] 8.3 杀掉应用,断网重连,冷启动进入会话再发送,确认 SSE 失败时降级到 HTTP 一次性回调,UI 仍能展示最终回复。
- [ ] 8.4 跑 `hvigorw assembleHap` 或项目内构建脚本,确保 0 error / 0 warning(尤其留意 `arkts-no-untyped-obj-literals`、`arkts-no-noninferrable-arr-literals`)。
