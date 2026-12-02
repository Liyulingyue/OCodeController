# OCodeController

OpenCode 的多后端远程控制客户端。**主线 = PWA 客户端 + Rust 单二进制后端**。

| 目录 | 说明 |
|---|---|
| `pwa/` | React 19 + Vite + TS 的 PWA 客户端（聊天 / 后端管理 / 账户云同步） |
| `server/` | Rust 单二进制后端：账户 API + PWA 静态托管 + opencode 反代 |
| `legacy/` | 已冻结归档（tag `legacy-arkts-final`）：鸿蒙 ArkTS 原生版 + 旧 Python/FastAPI 后端 |

## 架构

**两个容器，天然解耦**：

```
浏览器 ──https──> ocode-pwa (nginx, 静态站)
                        │  后端服务器地址在「我的」页里配置
                        │
                        ├─ 账户/云同步 ──https──> ocode-server (Rust 单二进制)
                        │                              ├─ /api/*  账户 API（登录、云同步、配置）
                        │                              └─ /oc/*   转发 opencode（SSE 逐块透传）
                        │
                        └─ 聊天流量 ────────────> 经 ocode-server /oc/* 到各 opencode
```

- **职责分离**：反代（`/oc/*`，纯转发）与账户（`/api/*`，自有功能）路径前缀严格分开，不混淆。
- **三种反代姿势**：
  - **地址式**（默认）：后端地址照填真实地址（如 `http://192.168.2.158:4096`），
    传输层自动包装成 `/oc/<base64url(地址)>/…`，反代纯转发、无需登录，凭据由本机携带。
  - **别名式**：给后端起个别名（`nuc1`），经云同步登记后走 `/oc/nuc1/…`——
    反代按**账户 JWT** 识别用户、查表注入凭据，URL 可读且多用户隔离。
  - **id 式**：`/oc/<后端id>`，同样按用户隔离查表。
- PWA 与后端可各自独立升级、独立扩缩容。

## 快速开始

### 本地开发

```bash
# 1) 构建 PWA
cd pwa && npm install && npm run dev          # http://localhost:5173

# 2) 启动后端
cd ../server && cargo run -- --db ./data/ocode.db --opencode http://127.0.0.1:4096
```

### 部署（两个容器，天然解耦）

| 容器 | 内容 | 端口 |
|---|---|---|
| `ocode-pwa` | PWA 静态站（nginx），**不依赖后端** | 80 |
| `ocode-server` | 账户 API + opencode 反代（Rust 单二进制） | 8080 |

```bash
docker compose up -d
```

- **PWA**：静态站；「我的」页里填后端服务器地址（同一地址既做账户 API 也做反代），也可直连任意 opencode
- **后端**：`/api/*` 账户 API（登录、云同步）、`/oc/*` 转发 opencode

### 生产（各给一个 https 域名）

```
https://pwa.example.com  →  ocode-pwa    (nginx + 自动证书)
https://api.example.com  →  ocode-server (账户 API + 反代)
```

- PWA → 后端是**跨源**调用，由后端 CORS 放行（`CORS_ORIGINS`，默认回显任意来源；
  生产建议写死 PWA 域名）。后端会回显具体 Origin 而非 `*`（带凭据时 `*` 会被浏览器拒绝）。
- **接 http 的 opencode**：PWA「我的」页把后端服务器填成 `https://api.example.com`
  （该地址同时是账户服务器），后端管理里照填真实地址 `http://192.168.2.158:4096` + 密码即可——
  https 页面访问 http 后端时会自动经服务器转发（`/oc/<base64url(地址)>/…`）。
  若后端是 https 但缺 CORS，可在同一页把反代模式切到「始终」。
- **反代暴露到公网时**：给后端加 `--proxy-token`（PWA 在同一页填同一个值）
  与 `OC_TARGET_POLICY=private`，避免被当成内网跳板。
- **上游是自签 https 的 opencode**：后端加 `--upstream-ca <ca.pem>`（信任该 CA）
  或 `--insecure-upstream`（跳过校验）；反代访问上游是服务器侧行为，不受浏览器证书信任约束。
- 也可以把上游写死在后端（浏览器不接触 opencode 密码）：
  ```bash
  UPSTREAMS="nuc1=http://192.168.2.158:4096"
  CREDENTIALS="nuc1=opencode:123456"
  ```
  PWA 里对应填 `https://api.example.com/oc/nuc1`。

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
