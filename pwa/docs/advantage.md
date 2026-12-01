# PWA 相对 opencode 自带 Web UI 的优势

面向"外出流量敏感"的场景，这里记录**实测数据**（2026-12，对 opencode v2.4.3 与本 PWA 构建产物）。

## 首屏传输量（实测）

| 项 | opencode 自带 Web UI | 本 PWA | 差异 |
|---|---|---|---|
| JS + CSS 传输量 | **1088.6 KB** | **157.6 KB** | **省 85%（6.9×）** |
| 原始（未压缩）体积 | 3.95 MB | ~530 KB | 省 87% |
| 单个主 JS 包 | 459 KB 传输（原始 1.59 MB） | 154 KB 传输 | — |
| 单个主 CSS | 89.8 KB 传输（原始 539 KB） | 4.8 KB 传输 | — |

测量方式：抓取页面 HTML 中的全部 `<script>/<link>` 资源，按 `Content-Encoding: gzip`
后的实际传输字节累加。

## 其余维度（诚实对照）

| 维度 | 结论 |
|---|---|
| 二次打开 | **平手** —— opencode 自带 UI 也有 `sw.js` + `manifest.webmanifest`，两边都会缓存 app shell |
| SSE 事件流 | **平手** —— 端点只支持 `types=` 过滤，**不支持按会话过滤**，其它会话的事件两边都要收 |
| 消息数据 | 本 PWA 可选"仅最新 20 条"（设置里的历史加载模式），opencode UI 按自己的策略加载 |
| 多后端统一管理 | **本 PWA 独有** —— 一个入口管理多个 opencode 实例，逐个切换 |
| 账户与云同步 | **本 PWA 独有** —— 登录后配置跨设备同步 |
| 移动端体验 | 本 PWA 专注手机：底部导航、沉浸模式、5 主题×深浅色、流式思考过程实时展示 |
| 容器管理 | **暂不做**（已从范围中移除） |

## 结论：优势在"首屏 + 多后端"，不在"运行时流量"

- **首屏省 85%** 是实打实的（移动网络首访最痛的一次性开销）
- **运行时流量（尤其 SSE）我们不占优**，因为服务端不提供会话级过滤
- 因此"外出流量"这个卖点应准确表述为：**首次加载更省 + 可缓存 app shell + 支持只拉最近 N 条消息**，
  而不是"整体流量更低"

## 附：SSE 类型订阅（已实现）

客户端只订阅消费的事件类型（`src/api/sse.ts` 的 `SUBSCRIBED_TYPES`），实测：

- 关键事件全部到位：`session.text.delta` / `session.reasoning.delta` /
  `session.execution.*` / `permission.asked`
- 噪声事件全部过滤：`session.instructions.updated` / `project.updated` /
  `session.step.started` / `session.inbox.enqueued` / `session.usage.updated`

⚠️ 数组型 query 参数必须**重复传**（`?types=a&types=b`），逗号分隔服务端解析不了。
