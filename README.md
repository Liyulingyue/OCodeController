# OCodeController

OpenCode 的多后端远程控制客户端。**主线 = PWA 客户端 + Rust 单二进制后端**。

| 目录 | 说明 |
|---|---|
| `pwa/` | React 19 + Vite + TS 的 PWA 客户端（聊天 / 后端管理 / 账户云同步） |
| `server/` | Rust 单二进制后端：账户 API + PWA 静态托管 + opencode 反代 |
| `legacy/` | 已冻结归档（tag `legacy-arkts-final`）：鸿蒙 ArkTS 原生版 + 旧 Python/FastAPI 后端 |

## 架构

```
浏览器 ──https──> ocode-server (Rust 单二进制)
                    ├─ /api/auth|devices|configs|sessions|sync → 账户 API
                    ├─ /api/* (其余)                            → 转发 opencode（SSE 逐块透传）
                    └─ /                                          → PWA 静态文件（SPA 回退）
```

同源部署 ⇒ **无 CORS、无混合内容**，PWA 可安装、可离线。

## 快速开始

```bash
# 1) 构建 PWA
cd pwa && npm install && npm run build      # 产物在 pwa/dist

# 2) 构建并启动后端
cd ../server && cargo build --release
./target/release/ocode-server \
  --db ./data/ocode.db \
  --static ../pwa/dist \
  --opencode http://127.0.0.1:4096
```

在 PWA 中：「账户服务器地址」与「后端地址」都填本服务地址即可。

## 功能要点

- **多后端统一管理**：一个入口管理多个 opencode 实例，逐个切换。
- **双协议适配**：自动探测后端是新版（`opencode serve`，`/api/` 前缀，强制鉴权）还是旧版
  （`opencode web --port`，裸路径），两端都能连。
- **流式体验**：SSE 实时呈现思考过程与正文，思考阶段不再"静默等待"。
- **账户与云同步**：登录后配置跨设备同步（经 `server/` 的 `/api/sync`）。
- **轻量**：首屏 ~157 KB（gzip），对比 opencode 自带 Web UI 的 ~1088 KB。

## 文档

| 文档 | 内容 |
|---|---|
| [pwa/docs/deploy.md](pwa/docs/deploy.md) | 部署：本地开发 / 局域网 / 生产同源反代 / 故障排查 |
| [pwa/docs/opencode-api.md](pwa/docs/opencode-api.md) | OpenCode 协议契约（v1/v2 对照）与踩坑清单 |
| [pwa/docs/advantage.md](pwa/docs/advantage.md) | 与 opencode 自带 Web UI 的实测对比 |
| [server/README.md](server/README.md) | 后端参数、部署、数据兼容性 |

## 环境要求

- PWA：Node 18+
- 后端：Rust 1.85+（`rustup`）；SQLite 静态编译进二进制，**无系统依赖**
- opencode：v2（`opencode serve`）或 v1（`opencode web --port`）

---

<details>
<summary>legacy 鸿蒙原生版说明（已冻结）</summary>

原为 OpenHarmony/HarmonyOS 原生应用（ArkTS），2026-12 冻结归档于 `legacy/OCodeControllerBackend`
同级目录。相关代码见 `legacy/entry/src/main/ets/`，开发规则见 `legacy/AGENTS.md`。
旧 Python 后端见 `legacy/OCodeControllerBackend/`（FastAPI，已由 Rust 版取代）。

</details>
