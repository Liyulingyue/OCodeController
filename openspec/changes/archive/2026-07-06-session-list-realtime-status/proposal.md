## Why

会话列表现在只可靠反映本 App 内 ChatPage 发起的请求。真实使用里还有两类场景必须被列表页看到:

- 用户退出 ChatPage 后,同一个 remote session 仍在 OpenCode 后端执行。
- 用户在 OpenCode Web、其他客户端或其他 App 里触发了同一个会话的执行。

这些状态不应该只靠进入 ChatPage 才刷新。SessionList 需要能实时或近实时展示每个会话的三态:

- 执行中:显示 running/蓝点。
- 执行完成且用户不在该会话页:显示 unread/红点。
- 用户进入会话页后:清 unread,但不误清还在执行的 running。

## What Changes

- **事件优先**:优先复用 OpenCode 的实时事件通道(当前仓库已有 `/event` SSE;如果目标后端提供 WS,按同一类 session 事件处理),由 `OpenCodeCore` 统一接收 `session.status`、`session.idle`、`message.updated` 等事件。
- **轮询兜底**:当实时事件通道不可用、断开或后端不支持时,启动周期轮询。轮询间隔必须在 10-30s 之间,默认使用 15s。
- **覆盖外部触发**:事件或轮询发现本地已知 remote session 在其他客户端进入 busy/retry/idle 或消息变化时,同步更新本 App 中对应会话卡片。
- **列表状态刷新**:继续复用 `OpenCodeCore.notifySessionsChanged()` -> `EntryAbility` -> `AppStorage.refreshSessionsNow` -> `SessionList @Watch` 的刷新链路。
- **未读语义**:会话从 running 结束、或轮询发现非当前会话有新完成消息时,仅在用户不在该 ChatPage 时未读 +1;同一次完成只能计一次。
- **资源边界**:实时监听器和轮询定时器必须可复用、可清理,不得因反复进入页面累积 listener/timer。

## Capabilities

### New Capabilities

- `session-list-realtime-status`:会话列表实时/近实时同步 working / unread / read 三态,覆盖本 App 退出 ChatPage 后的执行、其他客户端触发的同一 remote session 执行、实时事件优先和 10-30s 轮询兜底。

### Modified Capabilities

- 无。

## Impact

- **代码**:
  - `entry/src/main/ets/core/OpenCodeCore.ts` — 统一维护会话实时订阅、轮询兜底、running/unread 状态转换和去重。
  - `entry/src/main/ets/components/SessionList.ets` — 继续显示 `isWorking` / `unreadCount`,必要时触发 core 的列表监控启停,不接管全局 callback。
  - `entry/src/main/ets/entryability/EntryAbility.ets` — 继续保留全局 `setSessionsChangedCallback` 到 `AppStorage` 的桥。
  - `entry/src/main/ets/core/OpenCodeApiClient.ts` — 如现有 API 不足,补最小的 session/message 查询方法供轮询使用。
- **依赖**:不引入新依赖。
- **API 契约**:优先使用 OpenCode 实时事件;轮询只使用现有或经验证可用的 OpenCode session/message 查询接口。
- **UI 体验**:SessionList 展示 running 蓝点和 unread 红点/数字;不实现"已生成 N 条"进度。
- **回退**:关闭监控后恢复为手动/进入页面刷新;本地会话数据结构仍兼容现有字段。
