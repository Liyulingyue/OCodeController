## 1. 默认加载模式

- [x] 1.1 将 `OpenCodeCore.getMessageLoadMode()` 的默认值从 `all` 改为 `latest`。
- [x] 1.2 保留 AboutPage 现有"全部消息/仅最新20条"设置,不新增 `PAGINATION_ENABLED`、`paginationEnabled` 或第二套开关。
- [x] 1.3 首屏继续走现有 `loadHistoryPage(... limit=20, order='desc')`;不新增 `direction`、`loadOlderPage`、`loadNewerPage`。

## 2. ChatViewModel 校验

- [x] 2.1 确认 `loadHistoryPage` 兼容数组响应,并从 `X-Next-Cursor` 响应头回填下一页历史游标。
- [x] 2.2 失败兜底只返回缓存内容,不从缓存推断 `cursor.previous`。
- [x] 2.3 在实现说明中标注:`/session/{id}/message` 使用 `limit` / `before`,下一页游标来自 `X-Next-Cursor`。

## 3. ChatPage 列表渲染

- [x] 3.1 将消息滚动容器从 `Scroll` + `Column` + `ForEach` 改为 ArkUI `List` 懒加载。
- [x] 3.2 使用最小 `DisplayMessageDataSource` 或 `Repeat.virtualScroll` 支撑懒加载,不要抽通用列表框架。
- [x] 3.3 启用 `maintainVisibleContentPosition(true)`,用于上方插入历史消息后保持可见内容位置。
- [x] 3.4 保留现有顶部"加载历史消息..."与"没有更多消息"提示。

## 4. 上滑加载更老消息

- [x] 4.1 保留一个 `onReachStart` 触发入口,绑定现有 `loadPreviousMessages`。
- [x] 4.2 保留 `historyCursor.length === 0 || isLoadingHistory` 守卫,避免无游标和并发请求。
- [x] 4.3 请求成功后只做去重并插入 `messages` 头部;不手写 `currentOffset` / `scrollTo` / `setTimeout` 补偿。
- [x] 4.4 当响应 `cursor.previous` 为空或 `items.length === 0` 时,设置 `historyCursor=''`。

## 5. 首屏失败提示

- [x] 5.1 首屏请求失败但缓存非空时,显示"无法连接,已显示本地缓存"。
- [x] 5.2 首屏请求失败且缓存为空时,显示"暂无历史消息"。
- [x] 5.3 不新增历史分页"点击重试"条;失败时提示"加载历史消息失败"并保留游标,用户再次触顶即可重试。

## 6. 增量刷新与现有 sendMessage 协同

- [x] 6.1 校验 `sendMessage` 中 `beforeCursor` 拉增量的路径仍工作:`lastMsgCursor` 由 `latest` 首屏分支初始化。
- [x] 6.2 当增量请求超时/失败时,降级为直接把 `response` 追加为最新消息,避免"发完消息看不到回复"。
- [x] 6.3 校验 SSE `message.updated` / `text.delta` 事件在分页场景下仍正确更新 `streamingMessageId`,不在 `loadPreviousMessages` 完成后被回退。

## 7. 验证

- [ ] 7.1 新建一个会话跑 50 轮,杀掉应用冷启动进入,确认首屏只拉 20 条、视口在底部、上滑到顶触发分页后滚动不跳变。
- [ ] 7.2 制造断网:首屏失败应显示"无法连接,已显示本地缓存"或"暂无历史消息"中的一种。
- [x] 7.3 在 AboutPage 选择"全部消息",确认回到旧版整段拉取行为。
- [ ] 7.4 跑现有 ArkTS 编译(`hvigorw assembleHap` 或项目内 build 脚本),确保 0 error / 0 warning(尤其留意 `arkts-no-untyped-obj-literals`)。
