# OCodeController 项目指南

OpenCode 的多后端远程控制客户端。**主线是 PWA**，鸿蒙原生版已冻结归档。

## 仓库结构

| 目录 | 说明 |
|---|---|
| `pwa/` | **主线**：React 19 + Vite + TS 的 PWA 客户端（聊天/后端管理/账户云同步） |
| `OCodeControllerBackend/` | **主线**：FastAPI 账户服务器（登录/配置云同步/容器管理），部署于 `ocodecontroller.liyulingyue.com` |
| `legacy/` | 已冻结的鸿蒙 ArkTS 原生版（tag `legacy-arkts-final`），只读参考，**不做任何修改** |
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

## PWA 常用命令

```bash
cd pwa && npm install && npm run dev   # http://localhost:5173
npm run build                          # tsc + vite build
```

## Python 后端

FastAPI + SQLAlchemy(async SQLite) + Docker CLI 子进程管理容器。启动：`uvicorn app.main:app`（端口 8111）。
已知问题：无测试（`tests/` 为空）；auth_token 数据库明文存储。

## 冻结说明

- 旧版 specs/工作流（openspec）随鸿蒙版一起归档在 `legacy/openspec/`、`legacy/.opencode/`。
- 触碰 legacy 代码的 ArkTS/HarmonyOS 规则见 `legacy/AGENTS.md`（仅当确需考古时参考）。
