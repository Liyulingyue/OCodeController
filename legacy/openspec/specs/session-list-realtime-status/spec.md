# session-list-realtime-status Specification

## Purpose
定义 SessionList 如何显示远端会话执行状态、完成后的未读状态,以及实时事件不可用时的轮询兜底。

## Requirements

### Requirement: 会话列表实时显示执行状态
SessionList MUST 显示本 App 内、退出 ChatPage 后、以及其他客户端触发的同一 remote session 的执行状态。

#### Scenario: 本 App 退出 ChatPage 后会话仍在执行
- **WHEN** 用户从正在执行的 ChatPage 返回会话列表
- **AND** 后端会话仍处于 busy 或 retry
- **THEN** 对应会话卡片显示 running 状态
- **AND** 不因为进入列表页而清掉 running

#### Scenario: 其他客户端触发同一会话执行
- **WHEN** OpenCode Web、其他 App 或其他客户端让已绑定的 `remoteSessionId` 进入执行状态
- **THEN** 本 App 的会话列表在实时事件或轮询后显示 running 状态
- **AND** 用户不需要先进入该 ChatPage 才看到状态变化

#### Scenario: 执行完成后用户不在该会话页
- **WHEN** 会话从 running 变为 idle
- **AND** 用户当前不在该会话 ChatPage
- **THEN** 对应会话卡片清除 running
- **AND** `unreadCount` 增加一次
- **AND** 列表显示 unread 红点或未读数字

#### Scenario: 执行完成时用户正在该会话页
- **WHEN** 会话从 running 变为 idle
- **AND** 用户当前正在该会话 ChatPage
- **THEN** 对应会话清除 running
- **AND** `unreadCount` 不增加

### Requirement: 实时事件优先
OpenCodeCore MUST 优先使用 OpenCode 的实时事件通道同步会话状态。

#### Scenario: 实时事件通道可用
- **WHEN** 后端提供实时事件通道(WS 或当前 `/event` SSE)
- **THEN** OpenCodeCore 复用该连接接收 session/message 事件
- **AND** `session.status busy/retry` 更新 `isWorking=true`
- **AND** `session.idle` 更新 `isWorking=false` 并按未读规则处理
- **AND** `notifySessionsChanged()` 触发现有列表刷新桥

#### Scenario: 页面重复进入
- **WHEN** 用户多次进入或离开 SessionList / ChatPage
- **THEN** OpenCodeCore 不重复添加同一实时事件 listener
- **AND** 不因为页面生命周期累积 EventTarget listener

### Requirement: 无实时事件时使用 10-30s 轮询兜底
OpenCodeCore MUST 在实时事件不可用、断开或后端不支持时使用周期轮询兜底,轮询间隔必须在 10-30 秒之间。

#### Scenario: 实时事件不可用
- **WHEN** 实时事件连接失败、断开且无法恢复,或目标后端不支持实时事件
- **THEN** OpenCodeCore 启动 session 状态轮询
- **AND** 默认轮询间隔为 15 秒
- **AND** 实现不得使用低于 10 秒或高于 30 秒的默认周期

#### Scenario: 轮询发现会话正在执行
- **WHEN** 轮询发现某 remote session 处于 running/pending/busy/retry
- **THEN** 对应本地会话 `isWorking=true`
- **AND** SessionList 刷新后显示 running

#### Scenario: 轮询发现非当前会话有新完成消息
- **WHEN** 轮询发现非当前 ChatPage 的会话 latest message 发生变化并已完成
- **THEN** 对应本地会话清除 running
- **AND** `unreadCount` 最多增加一次

### Requirement: 复用现有会话列表刷新桥
SessionList MUST 继续通过现有 `AppStorage.refreshSessionsNow` 监听会话状态变化,不得接管 `OpenCodeCore.sessionsChangedCallback`。

#### Scenario: OpenCodeCore 通知列表刷新
- **WHEN** OpenCodeCore 调用 `notifySessionsChanged()`
- **THEN** EntryAbility 持有的 `sessionsChangedCallback` 写入 `AppStorage.refreshSessionsNow`
- **AND** SessionList 的 `@StorageLink('refreshSessionsNow') @Watch('onRefreshNow')` 触发 `refreshSessions()`

#### Scenario: SessionList 生命周期变化
- **WHEN** 用户进入或离开 SessionList
- **THEN** SessionList 不调用 `core.setSessionsChangedCallback(...)`
- **AND** 全局 EntryAbility 刷新桥仍保持可用

### Requirement: 不重复计未读
同一次会话完成 MUST 最多让 `unreadCount` 增加一次。

#### Scenario: 实时事件和 HTTP 回调都完成
- **WHEN** 同一次会话完成同时触发实时 idle 和 HTTP 回调兜底
- **THEN** `unreadCount` 最多增加一次

#### Scenario: 轮询重复看到同一条 latest message
- **WHEN** 多次轮询看到同一个 latest message id
- **THEN** `unreadCount` 不重复增加

#### Scenario: 用户进入 ChatPage
- **WHEN** 用户进入带未读的 ChatPage
- **THEN** `unreadCount` 清零
- **AND** 若后端仍在执行,`isWorking` 继续保持 true

### Requirement: 不实现进度计数
本变更 MUST NOT 为 SessionList 增加"已生成 N 条"进度计数或 AboutPage 轮询开关。

#### Scenario: 会话正在执行
- **WHEN** `project.isWorking === true`
- **THEN** SessionList 只展示 running 状态
- **AND** 不展示生成条数
