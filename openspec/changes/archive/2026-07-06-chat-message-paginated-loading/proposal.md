## Why

长会话(50+ 轮)场景下,用户每次进入 ChatPage 如果走默认"全部消息"模式,会一次性拉取该会话的全部消息并塞入 `messages` 数组,首屏渲染、内存占用、滚动体验都随历史长度线性恶化。项目里已经有 `messageLoadMode=latest`、`loadHistoryPage`、`loadPreviousMessages` 和 `load-more-messages` 变更骨架,本任务只把默认路径收敛到最新 20 条,并用 ArkUI 原生列表能力保持上滑加载历史时的视口稳定。

## What Changes

- **默认进入会话只拉取最近 20 条**:复用已有 `messageLoadMode=latest` 分支,把默认值从 `all` 改为 `latest`;AboutPage 现有"全部消息/仅最新20条"设置继续作为回退开关。
- **上滑加载更老消息复用现有能力**:沿用 `loadPreviousMessages`、`historyCursor`、`isLoadingHistory` 和 `load-more-messages` spec,不新建第二套分页能力。
- **视口位置保持用原生能力**:消息容器改用 ArkUI `List` + `LazyForEach` / `Repeat` 后启用 `maintainVisibleContentPosition(true)`,避免手写 `currentOffset` / `scrollTo` 补偿。
- **本地缓存只做失败兜底**:OpenCodeCore 的 `cacheMessages` / `getCachedMessages` 保持不变;缓存路径不推断分页游标。
- **API 契约收窄**:`GET /session/{id}/message` 使用 `limit` 首屏减载,更早消息游标来自响应头 `X-Next-Cursor`,下一页请求使用 `before`。

## Capabilities

### New Capabilities

- 无。

### Modified Capabilities

- `load-more-messages`: 扩展已有"滚动到顶部加载历史消息"能力,补上默认最新 20 条、原生视口保持、缓存兜底边界。

## Impact

- **代码**:
  - `entry/src/main/ets/core/OpenCodeCore.ts` — `getMessageLoadMode()` 默认值从 `all` 改为 `latest`;`cacheMessages` / `getCachedMessages` 保持不变。
  - `entry/src/main/ets/pages/ChatPage.ets` — 复用现有 `loadHistory`、`loadPreviousMessages`、`historyCursor`、`isLoadingHistory`;消息列表改用 ArkUI `List` 原生保持视口。
  - `entry/src/main/ets/viewmodel/ChatViewModel.ts` — 保留 `loadHistoryPage` 现有签名,兼容数组响应和响应头分页游标。
- **依赖**:不引入新依赖,继续使用 `@ohos.net.http` 调用 opencode web。
- **API 契约**:当前 `/session/{id}/message` 文档支撑 `limit` / `before`;下一页游标通过 `X-Next-Cursor` 响应头返回。
- **UI 体验**:首屏速度提升、内存占用降低;长会话滚动期间不再因一次性插入大量节点而卡顿。
