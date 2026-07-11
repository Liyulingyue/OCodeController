## Context

`OCodeController` 鸿蒙端(ArkTS)的 `ChatPage` 当前实现里,默认消息加载模式仍是 `all`,因此 `loadHistory` 会走 `GET /session/{id}/message` 不带 `limit` 的旧路径,后端返回该会话的**全部**消息,前端通过 `toDisplayMessages` 全部塞进 `@State messages`。当一个会话跑出 50+ 轮后,出现以下问题:

1. 首次进入 `ChatPage` 时一次性把整段历史插入 `messages`,ArkUI 的 diff 成本与首次布局时间随消息数线性增长。
2. 内存里常驻整段消息对象(含 parts、reasoning、tool 状态),冷启动多个会话时内存压力明显。
3. 长会话上下滚动容易丢帧。

`ChatViewModel.loadHistoryPage` 与 `ChatPage.loadPreviousMessages` 已实现"分页+上滑加载"骨架,`refresh-previous-conversations` 也已经定义了 `load-more-messages` 能力。本变更不再新建第二套能力,只处理以下缺口:
- 默认路径:已有 `latest` 模式没有成为默认值,普通用户仍会走全量加载。
- 视口保持:当前 `Scroll` + `ForEach` 方案没有使用 ArkUI 为聊天历史场景提供的 `List.maintainVisibleContentPosition(true)`。
- 失败态:首次失败时仅回退到缓存,UI 缺一个明确的"无法连接,已显示本地缓存"提示。

`OpenCodeCore.cacheMessages` / `getCachedMessages` 仍作为离线兜底来源,本变更不修改其后端协议。

## Goals / Non-Goals

**Goals:**
- 默认首屏仅拉取最近 20 条消息,可交互时间与消息总量解耦。
- 上滑到顶时复用已有分页追加更老消息,滚动位置由 ArkUI 原生列表能力保持。
- 到达历史尽头继续显示现有"没有更多消息"提示,且不再发请求。
- 首屏失败时给出"本地缓存/无历史"两种状态的明确提示。
- 复用现有 `OpenCodeCore` / `loadHistoryPage` / `loadPreviousMessages` 能力,**不引入新依赖、不新增开关、不新增分页 API**。

**Non-Goals:**
- 不实现下拉刷新(从上向下拉)加载"更新的消息"——本场景下 SSE 已承担实时推送。
- 不实现消息搜索、消息收藏、消息删除等业务能力。
- 不重构 `OpenCodeApiClient` 的整体结构,不拆 `loadOlderPage` / `loadNewerPage`。
- 不新增 `PAGINATION_ENABLED` / `paginationEnabled` 开关;已有 `messageLoadMode` 就是回退开关。

## Decisions

### 1. 复用 `messageLoadMode`,不新增开关
**决定**:`OpenCodeCore.getMessageLoadMode()` 默认值改为 `latest`;AboutPage 已有"全部消息/仅最新20条"设置,继续作为用户回退路径。
**理由**:同一个偏好已经覆盖"是否分页首屏"语义,新增 `PAGINATION_ENABLED` 或 `StorageLink('paginationEnabled')` 会制造第二个真相来源。

### 2. 复用 `loadHistoryPage`,不新增分页 API
**决定**:`ChatViewModel.loadHistoryPage` 继续保留当前 `cursor` / `limit` / `order` 签名;内部把更早消息游标映射为 `/session/{id}/message?before=...`,并从 `X-Next-Cursor` 响应头回填 `cursor.previous`。
**理由**:调用点只需要"下一页历史游标"这个语义,不需要暴露后端查询参数名。
**API 备注**:当前 `/session/{id}/message` 文档公开 `limit` / `before`;响应 body 是消息数组,下一页游标在响应头 `X-Next-Cursor`。

### 3. 视口保持交给 ArkUI `List`
**决定**:把消息滚动容器从 `Scroll` + `Column` + `ForEach` 改成 `List` + `LazyForEach` 或 `Repeat` 懒加载,并启用 `maintainVisibleContentPosition(true)`。
**理由**:HarmonyOS 官方文档明确该属性用于"显示区域上方插入或删除数据时保持可见内容位置不变",并给出"上滑无限加载历史消息"示例。手写 `currentOffset` / `scrollTo` / `setTimeout` 是平台已有能力的重复实现。
**约束**:`maintainVisibleContentPosition(true)` 对 `ForEach` 插入不生效,必须配合 `LazyForEach` 或懒加载 `Repeat`。

### 4. 边界判定沿用现有状态
**决定**:`historyCursor === '' && messages.length > 0 && !isLoadingHistory` 继续显示"没有更多消息";不新增 `reachedEnd`。
**理由**:当前 UI 已能从 `historyCursor` 派生边界态,单独状态会有同步风险。

### 5. 失败态只补首屏提示
**决定**:首屏 `loadHistoryPage` 失败并回退缓存时显示"无法连接,已显示本地缓存";失败且无缓存时显示"暂无历史消息"。历史分页失败显示"加载历史消息失败",保留原 `historyCursor`,用户再次触顶即可重试。
**理由**:首屏是否看到最新内容会影响用户判断;上滑加载失败可以下次触顶再触发。

## Risks / Trade-offs

- [R1: 目标后端不返回 `X-Next-Cursor`] → 仍可用 `limit=20` 完成首屏减载;`historyCursor=''` 时不触发上滑翻页。
- [R2: List 数据源改造引入 ArkTS 类型错误] → 只做一个最小 `DisplayMessageDataSource`,不抽泛型基类。
- [R3: 缓存膨胀] → `OpenCodeCore` 现有缓存策略保持不动;缓存只做失败兜底,不承担分页完整性。

## Migration Plan

1. 将 `OpenCodeCore.getMessageLoadMode()` 默认值改为 `latest`。
2. 将 ChatPage 消息容器改为 ArkUI `List` 懒加载并启用 `maintainVisibleContentPosition(true)`。
3. 保留 AboutPage 现有"全部消息"选项作为回滚路径。
4. 验证流程:新建会话跑 50 轮,杀掉应用冷启动,确认首屏只拉 20 条、视口在底部;上滑到顶触发分页,确认滚动不跳变;断网测试缓存兜底提示。

## Open Questions

- 是否还需要兼容 `/api/session/{id}/message` 的 `cursor/order` 返回结构?当前页面继续使用现有 `/session/{id}/message`。
