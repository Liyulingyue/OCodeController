## Context

`OCodeController` 已经有列表刷新桥:

- `OpenCodeCore.notifySessionsChanged()` 调用 `sessionsChangedCallback(timestamp)`。
- `EntryAbility` 注册 callback,写入 `AppStorage.refreshSessionsNow`。
- `SessionList` 通过 `@StorageLink('refreshSessionsNow') @Watch('onRefreshNow')` 调用 `refreshSessions()`。

这条桥仍然保留。缺口不是 UI 怎么刷新,而是 `OpenCodeCore` 需要在用户离开 ChatPage、或其他客户端触发 remote session 时继续知道 session 的运行状态。

## Goals / Non-Goals

**Goals:**
- SessionList 能显示外部触发或后台继续执行的会话状态。
- 有实时事件通道时优先事件驱动。
- 没有实时事件或事件断开时,用 10-30s 周期轮询兜底,默认 15s。
- 执行中显示 working;执行完成且用户不在该会话页时显示 unread。
- 不重复计未读,不累积 listener/timer。

**Non-Goals:**
- 不做"已生成 N 条"进度。
- 不新增 AboutPage 开关。
- 不新增独立事件总线。
- 不为每个页面各自注册一套全局 callback。

## Decisions

### 1. 状态归口在 OpenCodeCore

`OpenCodeCore` 维护每个本地会话的 `isWorking` 和 `unreadCount`。SessionList 只读这些字段并通过现有 AppStorage watch 刷新。

理由:同一个 remote session 可以被 ChatPage、本 App 列表页、OpenCode Web 或其他客户端改变。状态归在 core,页面只展示,最少重复逻辑。

### 2. 实时事件优先

优先复用 OpenCode 实时事件通道。当前代码已有 `/event` SSE;如果目标后端实际提供 WS,实现时只需要把事件接入到同一套 session 状态处理逻辑:

- `session.status busy/retry` -> `project.isWorking = true`。
- `session.idle` -> `project.isWorking = false`;若用户不在该 ChatPage,未读 +1。
- `message.updated` / `message.part.updated` 可作为外部消息变化信号,用于补齐未读或刷新列表。

实时连接由 core 复用,不得因多次进入 SessionList/ChatPage 重复添加 listener。

### 3. 轮询作为兜底,默认 15s

当实时事件不可用、断开或目标后端不支持时,core 启动一个列表状态轮询。轮询间隔使用常量 `SESSION_STATUS_POLL_INTERVAL_MS = 15000`,并且实现必须保持在 10-30s 之间。

轮询只做三件事:

- 拉取可见/已绑定的 remote session 最新状态或最新消息。
- 推断 `isWorking`:优先用后端状态字段;没有状态字段时,用最新消息 part 的 `pending/running` 状态保守判断。
- 推断未读:非当前会话出现新的完成消息或从 working 转 idle 时,未读 +1。

### 4. 外部触发按 remoteSessionId 匹配

事件或轮询拿到 `sessionID` 后,先按本地 `project.remoteSessionId` 匹配会话卡片。匹配到则更新该 project。

如果轮询发现同一 backend/directory 下出现本地没有的 remote session,实现时先走最小同步:刷新远端 session 列表并把可映射的 session 放进本地列表。无法可靠映射时只记录日志,不猜。

### 5. 未读只按状态转换计一次

未读自增只发生在以下情况:

- `isWorking` 从 true 变 false,且用户不在该 ChatPage。
- 或轮询发现非当前会话 latest message id 变更为新的完成消息。

进入 ChatPage 清 `unreadCount`,但不清 `isWorking`。重复 idle、重复轮询同一 latest message、HTTP 回调和实时事件同时到达时,同一次完成最多 +1。

## Risks / Trade-offs

- [R1: 后端没有明确状态接口] -> 用实时事件优先;轮询时只做保守推断,不显示精细进度。
- [R2: 轮询耗电/耗流量] -> 默认 15s,只在需要列表状态同步时运行,离开可清理。
- [R3: 重复 listener 警告] -> core 复用单个连接/定时器,页面生命周期只调用 start/stop,不得每次刷新都 `on(...)`。
- [R4: 外部新 session 映射不可靠] -> 只同步能按 backend/directory/sessionID 明确映射的 session。

## Migration Plan

1. 把 `session-list-realtime-status` 任务从"只补 idle 未读"改为"事件优先 + 轮询兜底 + 外部触发同步"。
2. 在 `OpenCodeCore` 增加或整理 session 状态监控入口,复用现有 SSE 事件处理。
3. 增加 15s 轮询兜底,并确保 listener/timer 不重复注册。
4. 保持 SessionList 只展示 `isWorking` / `unreadCount` 并走现有 AppStorage 刷新桥。
5. 用脚本或构建验证 running/unread 转换、重复计数、listener/timer 数量边界。
