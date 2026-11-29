# chat-streaming-recovery Specification

## Purpose
定义 ChatPage 流式消息恢复的前端状态源、SSE/HTTP 双链路收口、占位清理和可观测性要求。

## Requirements

### Requirement: 按 messageID 更新 messages 列表
前端 MUST 直接以 `messages` 列表作为流式渲染状态源,按 messageID 独立追加 `text.delta` / `message.part.delta`,新 assistant message 到达时 MUST 在 `messages` 列表中创建或更新卡片。

#### Scenario: 思考/工具/回复三段式到达
- **WHEN** 用户发送一条消息后,opencode web 通过 SSE 依次推送 `message.updated(role=assistant,id=m1)`、`text.delta(messageID=m1,delta="…")`、`message.updated(role=assistant,id=m2)`、`text.delta(messageID=m2,delta="…")`、`message.updated(role=assistant,id=m3)`、`text.delta(messageID=m3,delta="…")`
- **THEN** `messages` 列表依次新增 m1、m2、m3 三个占位卡片,每张卡片按各自 `text.delta` 实时刷新 `content`
- **AND** 三张卡片互不覆盖,后到的 `text.delta` 不会清空先到卡片的文本
- **AND** 实现不得新增 `streamingById` / `pendingPlaceholderIds` / `sseDeliveredAny` 作为第二套流式状态源

#### Scenario: 同一 messageID 连续多个 delta
- **WHEN** 同一 `messageID` 在毫秒级连续收到 10 个 `text.delta` 事件
- **THEN** 该 message 卡片的 `content` 累加 10 个 delta,期间不应触发整张卡片重建
- **AND** `scrollToBottom` 仅在 `messages.length` 变化或当前在底部时调用

#### Scenario: 收到 message.part.delta(无顶层 text.delta 的旧协议)
- **WHEN** opencode web 推送 `message.part.delta` 而非 `text.delta`,且 `part.type === 'text'`
- **THEN** 按相同规则把 `part.text` 追加到该 messageID 的 `content`

#### Scenario: delta 早于 message.updated 到达
- **WHEN** 收到 `text.delta(messageID=m1,delta="A")`,但 `messages` 中还没有 m1
- **THEN** 前端创建 id=m1 的 assistant loading 卡片
- **AND** m1.content 为 `"A"`

### Requirement: assistant message 完成判定
前端 MUST 在收到 `message.updated(info.finish !== '')` 或 `session.idle` 时,把对应 message 的 `isLoading` 置为 `false`。

#### Scenario: 单 message 完成后被关闭
- **WHEN** 收到 `message.updated` 且 `info.id` 命中某张正在 loading 的卡片、`info.finish` 不为空
- **THEN** 该卡片的 `isLoading` 置 `false`
- **AND** `isLoading`(按钮的全局 loading)只在 `session.idle` 到达时统一置 `false`

#### Scenario: session.idle 兜底关闭
- **WHEN** 收到 `session.idle` 且仍有卡片处于 `isLoading === true`
- **THEN** 把所有 `isLoading === true` 的卡片统一置 `false`
- **AND** 触发"最终收口":把"思考中"占位的发送按钮恢复为"发送"

### Requirement: HTTP 与 SSE 双链路收口
`sendMessagePersistent` 的 HTTP 响应 MUST 仅在本次发送起始 index 之后尚未出现任何真实 assistant SSE 卡片时,才把响应体作为兜底插入;否则 MUST 跳过响应体,仅追加历史刷新中 id 不存在的新消息,并清除本轮 `user-${ts}` / `loading-${ts}` 临时占位。

#### Scenario: SSE 先交付,HTTP 响应到达
- **WHEN** SSE 已经把 m1、m2、m3 全部交付(每条都收到 `message.updated` + 至少一个 `text.delta` + `finish`),随后 `sendMessagePersistent` 的 HTTP 200 响应到达
- **THEN** 不再插入 HTTP 响应中的 message 实体
- **AND** 若现有历史刷新返回新消息,仅追加 `id` 不在当前 `messages` 中的条目

#### Scenario: SSE 未交付,HTTP 兜底
- **WHEN** 历史消息中已有旧 assistant 卡片,但本次发送起始 index 之后 SSE 一直没有交付真实 assistant 卡片,且 `sendMessagePersistent` 的 HTTP 200 响应到达
- **THEN** 把响应中的 message 插入 `messages` 末尾,`isLoading=false`
- **AND** 把"思考中"占位卡片移除

#### Scenario: SSE 出现但仅交付部分,HTTP 补齐
- **WHEN** SSE 交付了 m1,m2 仍在流式中,HTTP 响应同时到达
- **THEN** 不重复插入 m1
- **AND** 若历史刷新返回 m2,因 id 已存在而不重复插入

### Requirement: 修复"非当前流式 ID 占位被误删"
`finalizeStreamingMessage` MUST 仅清除本轮已有真实 assistant SSE 卡片时残留的 `loading-${ts}` 占位,不得删除"非 `streamingMessageId` 但合法的 message 卡片"。

#### Scenario: 多条 message 收尾
- **WHEN** `session.idle` 到达,`messages` 包含 m1、m2、m3 三张已交付的卡片,且仍有一张 `loading-${ts}` 占位
- **THEN** 仅删除 `loading-${ts}` 占位卡片
- **AND** m1、m2、m3 全部保留

#### Scenario: 单条流式收尾
- **WHEN** 历史上只发过一条 message,且 SSE 仅交付了 m1
- **THEN** m1 的 `isLoading` 置 `false`,无其他卡片被删除

### Requirement: SSE 默认启用且不新增设置项
`OpenCodeCore.SSE_ENABLED` MUST 默认 `true`;本变更 MUST NOT 新增 AboutPage "实时流式"开关、`StorageLink('sseEnabled')` 或 EntryAbility 同步逻辑。

#### Scenario: 首次安装启动
- **WHEN** 用户首次启动 APP
- **THEN** `SSE_ENABLED` 取默认值 `true`,`ChatPage` 进入时按 SSE 链路工作

#### Scenario: 后端不支持 `/event` 时降级
- **WHEN** `startSse` 因网络或 4xx 失败
- **THEN** 不阻塞用户:HTTP 路径继续工作,SSE 失败仅打日志
- **AND** 仍展示"思考中"占位,确保用户能看到进度

### Requirement: 流式状态可观测
前端 MUST 在 `message.updated` 创建/完成、`session.idle`、错误路径输出可定位日志;`text.delta` / `message.part.delta` MUST NOT 以 info 级别打印完整文本。

#### Scenario: 排查"消息没出来"
- **WHEN** 现场反馈某条消息始终不显示
- **THEN** 日志中能找到:`send start → message.updated(id=m1, role=assistant) → message.updated(id=m1, finish="stop") → session.idle` 的关键序列
- **AND** delta 细节仅在 debug 日志中保留长度,不刷 info 日志
