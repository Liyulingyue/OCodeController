# load-more-messages Specification

## Purpose
TBD - created by archiving change refresh-previous-conversations. Update Purpose after archive.
## Requirements

### Requirement: 滚动到顶部加载历史消息

系统 MUST 允许用户通过滚动到消息列表顶部来加载更早的消息,并在向列表头部插入历史消息时保持当前可见内容位置不变。

#### Scenario: 用户滚动到顶部且存在更早消息
- **当** 用户滚动到消息列表顶部且 `historyCursor` 非空且 `isLoadingHistory` 为 `false` 时
- **则** 系统使用 `loadHistoryPage`（内部以 `before=historyCursor` 请求）获取上一页消息
- **并且** 在请求期间设置 `isLoadingHistory = true`
- **并且** 将加载的消息去重后添加到现有 `messages` 数组的头部
- **并且** 消息容器通过 ArkUI `List.maintainVisibleContentPosition(true)` 保持可见内容位置

#### Scenario: 用户滚动到顶部但无更多历史
- **当** 用户滚动到顶部但 `historyCursor` 为空时
- **则** 系统不发起请求
- **并且** 显示一个不显眼的"没有更多消息"提示

#### Scenario: 正在加载中
- **当** 用户滚动到顶部但 `isLoadingHistory` 为 `true` 时
- **则** 系统不发起新的请求

#### Scenario: 请求完成且还有更多历史
- **当** 请求完成且响应头 `X-Next-Cursor` 非空时
- **则** 系统将 `historyCursor` 更新为新的 `X-Next-Cursor` 值
- **并且** 设置 `isLoadingHistory = false`

#### Scenario: 请求完成且无更多历史
- **当** 请求完成且没有返回 `X-Next-Cursor` 时
- **则** 系统设置 `historyCursor = ''`
- **并且** 设置 `isLoadingHistory = false`

#### Scenario: 请求遇到错误
- **当** 由于网络错误或非 200 响应导致请求失败时
- **则** 系统设置 `isLoadingHistory = false`
- **并且** 保留原 `historyCursor` 以便下次触顶重试
- **并且** 显示"加载历史消息失败"提示
- **并且** 记录错误日志而不崩溃

### Requirement: 加载指示器

系统 MUST 在获取历史消息时在消息列表顶部显示加载指示器。

#### Scenario: 加载过程中加载指示器可见
- **当** `isLoadingHistory` 为 `true` 时
- **则** 在滚动区域中第一条消息上方显示加载指示器
- **当** 请求完成或失败时
- **则** 隐藏加载指示器

### Requirement: 页面加载时的初始状态

系统 MUST 默认只加载最近 20 条消息,并根据页面初始加载结果初始化历史消息加载状态。

#### Scenario: 默认进入已有历史的会话
- **当** 用户从会话列表进入 ChatPage 且 `realSessionId` 已存在
- **则** 系统默认使用 `messageLoadMode = 'latest'`
- **并且** 前端以 `limit=20` 请求 `GET /session/{id}/message`
- **并且** 如果响应头包含 `X-Next-Cursor`,则将 `historyCursor` 设置为该值
- **并且** 如果响应头不包含 `X-Next-Cursor`,则将 `historyCursor` 设置为空字符串

#### Scenario: 初始请求未完成但本地缓存已显示
- **当** 页面已渲染本地缓存且首次历史请求仍在进行中
- **则** 系统显示"加载历史消息..."提示
- **并且** 不显示"没有更多消息"

#### Scenario: 用户选择全部消息模式
- **当** 用户在 AboutPage 选择"全部消息"
- **则** 系统使用旧版整段历史加载路径

#### Scenario: 初始请求失败但本地有缓存
- **当** 首屏请求失败且 `OpenCodeCore.getCachedMessages(sessionId)` 返回非空缓存
- **则** 系统渲染本地缓存
- **并且** 显示"无法连接,已显示本地缓存"
- **并且** 不从缓存推断 `historyCursor`

#### Scenario: 初始请求失败且本地无缓存
- **当** 首屏请求失败且本地无任何缓存
- **则** `messages` 保持空数组
- **并且** 显示"暂无历史消息"
