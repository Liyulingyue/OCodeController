## 1. 重新确认实时来源与会话映射

- [x] 1.1 确认当前 OpenCode 后端实时通道形态:优先复用已有 `/event` SSE;如果目标后端实际提供 WS,记录实际接入点。
- [x] 1.2 梳理 `OpenCodeCore` 中 `remoteSessionId -> OpenCodeProject` 的匹配路径,确保外部客户端触发同一 remote session 时能命中本地会话。
- [x] 1.3 确认轮询可用的最小 API:session 列表、单 session 最新消息、或可用状态字段;不要假设不存在的状态接口。

## 2. OpenCodeCore 会话状态监控

- [x] 2.1 在 `OpenCodeCore` 中增加统一的会话状态处理入口,供实时事件和轮询共同调用。
- [x] 2.2 `session.status busy/retry` 或轮询发现 running/pending 时,设置 `project.isWorking = true` 并 `notifySessionsChanged()`。
- [x] 2.3 `session.idle` 或轮询发现执行结束时,设置 `project.isWorking = false`。
- [x] 2.4 若用户不在该会话 ChatPage,完成时 `unreadCount += 1`;若用户正在该 ChatPage,不增加未读。
- [x] 2.5 进入 ChatPage 时只清 `unreadCount`,不清 `isWorking`。

## 3. 实时事件优先

- [x] 3.1 复用现有 `/event` SSE 连接处理 session/message 事件;如实际后端使用 WS,按同一事件模型接入。
- [x] 3.2 保证同一 backend/session 只有一个有效实时 listener,重复进入页面不重复 `on(...)`。
- [x] 3.3 实时连接断开时记录状态,允许后续进入轮询兜底。

## 4. 10-30s 轮询兜底

- [x] 4.1 新增默认轮询间隔常量 `SESSION_STATUS_POLL_INTERVAL_MS = 15000`,并保证默认值在 10-30s 之间。
- [x] 4.2 当实时事件不可用、断开或后端不支持时启动轮询;实时事件恢复后停止或降级轮询。
- [x] 4.3 轮询只覆盖已绑定或可明确映射的 remote session,避免猜测错误会话。
- [x] 4.4 轮询发现最新消息变化或 running/idle 状态变化时,通过统一状态入口更新 `isWorking` / `unreadCount`。
- [x] 4.5 页面离开或监控停止时清理 timer,不得累积定时器。

## 5. SessionList 刷新桥保持不变

- [x] 5.1 不在 `SessionList` 注册或清空 `core.setSessionsChangedCallback(...)`。
- [x] 5.2 `EntryAbility` 继续持有全局 `setSessionsChangedCallback`,并继续写 `AppStorage.refreshSessionsNow`。
- [x] 5.3 `SessionList` 继续通过 `@StorageLink('refreshSessionsNow') @Watch('onRefreshNow')` 调用 `refreshSessions()`。
- [x] 5.4 SessionList 只展示 running 蓝点和 unread 红点/数字,不展示"已生成 N 条"。

## 6. 去重与资源保护

- [x] 6.1 同一次完成在实时 idle、HTTP 回调、轮询三条路径同时到达时,`unreadCount` 最多 +1。
- [x] 6.2 重复轮询同一个 latest message id 时不重复 +1。
- [x] 6.3 增加最小脚本或检查,防止重复 listener/timer 导致 `MaxListenersExceededWarning`。

## 7. 验证

- [x] 7.1 用户从 ChatPage 返回 SessionList 后,该会话仍在执行时显示 running。
- [x] 7.2 用户在 OpenCode Web/其他客户端触发已绑定会话执行后,本 App SessionList 通过实时事件或轮询显示 running。
- [x] 7.3 执行完成且用户不在该 ChatPage 时,SessionList 清 running 并显示 unread。
- [x] 7.4 用户正在该 ChatPage 时执行完成,不增加 unread。
- [x] 7.5 实时事件不可用时,轮询间隔为 10-30s 内的默认值(15s),并能刷新状态。
- [x] 7.6 反复进入/退出 SessionList 或 ChatPage 不累积 listener/timer。
- [x] 7.7 跑 `openspec validate session-list-realtime-status --strict`。
- [x] 7.8 跑 `hvigorw assembleHap` 或项目内构建脚本,确保 ArkTS 无新增错误。
