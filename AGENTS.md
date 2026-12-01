# OCodeController 项目指南

OpenCode 的多后端远程控制客户端。**主线 = PWA 客户端 + Rust 单二进制后端**；
鸿蒙原生版与旧 Python 后端均已冻结归档在 `legacy/`。

## 仓库结构

| 目录 | 说明 |
|---|---|
| `pwa/` | **主线**：React 19 + Vite + TS 的 PWA 客户端（聊天/后端管理/账户云同步） |
| `server/` | **主线**：Rust 单二进制后端（账户 API + PWA 静态托管 + opencode 反代） |
| `legacy/` | 已冻结归档（tag `legacy-arkts-final`）：鸿蒙 ArkTS 原生版 + 旧 Python/FastAPI 后端，只读参考，**不做任何修改** |
| `references/opencode/` | 上游 OpenCode 完整源码（dev 分支本地 clone，gitignore，仅本地参考） |

## PWA 开发约定

- 技术栈：React + Vite + TS + Tailwind v4 + zustand + idb + react-router。
- **协议适配**：OpenCode 服务端存在 v1/v2 两代不兼容协议，客户端按后端 URL 运行时探测并适配。
  所有 OpenCode API 调用必须经 `pwa/src/api/opencodeClient.ts` 门面，禁止在页面里直接拼路径。
  契约与坑清单：**`pwa/docs/opencode-api.md`（改动协议前必读）**，对照上游源码 `references/opencode/packages/protocol/` 校准。
- 归一化边界：v2 消息在适配层转成 `{info, parts}` 模型，渲染层不感知协议。
- 持久化：配置用 zustand persist（localStorage）；消息缓存/草稿用 IndexedDB（`src/db/`）按 sessionId 分存。
- 主题：CSS 变量驱动（`src/theme/themes.ts`），组件只用语义类（`bg-surface` 等）。
- 常见错误：不手写 base64（用 `util.ts` 的 `toBase64Utf8`）、不用 `Date.now()` 当 ID、
  GET 请求不带 `Content-Type`（避免 CORS 预检）。
- **调试提示**：改动 `src/stores/*.ts` 后若页面白屏（`#root` 为空），多半是 Vite 热替换导致
  zustand store 出现双实例（旧实例缺少新导出的方法）——**重启 dev server** 即可，不是代码 bug。

## 后端（Rust）

- 技术栈：axum + tokio + rusqlite(bundled) + jsonwebtoken + bcrypt + reqwest(rustls/ring)。
- **一个二进制三件事**：`/api/{auth,devices,configs,sessions,sync}` 账户 API；
  `/api/*` 其余路径转发 opencode（SSE 逐块透传）；`/` 托管 PWA 静态文件（SPA 回退）。
- **契约必须与旧 Python 版一致**：路径、请求体、响应字段顺序、错误文案逐字对齐，
  PWA 客户端零改动。口令散列 bcrypt cost 12，数据可复用同一个 SQLite 库。
- 单连接 + Mutex（SQLite 写入本就串行化）；**事务内不要调用会重新加锁的公开方法**（曾致死锁）。
- 改接口前先读 `pwa/docs/opencode-api.md` 与 `server/README.md`。

### 常用命令

```bash
cd server
cargo build --release     # 单二进制产物
cargo test                # 单元测试
./target/release/ocode-server --db ./data/ocode.db --static ../pwa/dist --opencode http://127.0.0.1:4096

cd pwa
npm install && npm run dev   # http://localhost:5173
npm run build                # tsc + vite build
```

### 部署形态

```
浏览器 ──https──> ocode-server ──http──> opencode
                   ├─ /api/*  → 账户 API
                   ├─ /api/*  → 转发 opencode（同源 → 无 CORS、无混合内容）
                   └─ /       → PWA 静态文件
```

PWA 中「账户服务器地址」与「后端地址」都填同一域名即可。详见 `pwa/docs/deploy.md`。

## 冻结说明

- 旧 Python 后端（FastAPI）在 `legacy/OCodeControllerBackend/`，仅作参考；生产切换由你择机进行。
- 旧版 specs/工作流（openspec）在 `legacy/openspec/`、`legacy/.opencode/`。
- 触碰 legacy 代码的 ArkTS/HarmonyOS 规则见 `legacy/AGENTS.md`（仅当确需考古时参考）。
