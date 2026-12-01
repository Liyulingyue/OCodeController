# ocode-server

OCodeController 后端：**一个可执行文件**同时承担三件事。

```
ocode-server
├── /api/auth/*, /api/devices, /api/configs, /api/sessions, /api/sync → 账户 API
├── /api/*  (其余路径)                                                → 转发 opencode
├── /                                                            → PWA 静态文件
└── /health                                                        → {"status":"ok"}
```

替代旧的 `OCodeControllerBackend/`（Python + FastAPI + SQLAlchemy + Docker），
不再需要 Python 运行时、虚拟环境、pip 依赖或 docker-compose。

## 路由与职责划分

**两拨功能，前缀严格分离，互不混淆**：

| 前缀 | 归属 | 内容 |
|---|---|---|
| `/api/*` | **账户 API**（本服务自有） | `/api/auth/*` 登录、`/api/sync` 云同步、`/api/configs`、`/api/sessions`、`/api/devices` |
| `/oc/*` | **反代**（转发 opencode） | `/oc/<段>/*` → 对应上游的 opencode API（段 = base64url 地址 / 静态名 / 后端 id） |
| `/` | 静态托管 | PWA 构建产物（SPA 回退） |
| `/health`、`/__upstreams` | 服务自身 | 健康检查、上游清单（不含凭据） |

> 刻意**不用** `/api/*` 转发 opencode：两者前缀不同，语义清晰，
> 且 opencode 将来新增 `/api/*` 端点也不会与账户 API 冲突。

## 为什么这样切分路径

opencode v2 的全部 API 都在 `/api/` 下（`/api/session`、`/api/event`…）。
若直接把转发也挂在 `/api/*`，就会出现"同一前缀两套语义"（本服务自有 vs 转发），
既容易混淆，也会与 opencode 的新端点撞车。故转发统一走 `/oc/<name>/`，
账户 API 独占 `/api/*`。

## 构建

```bash
cd server
cargo build --release        # 产物 target/release/ocode-server
cargo test                   # 单元测试
```

需要 Rust 1.75+（`rustup`）。SQLite 由 `rusqlite` 的 `bundled` 特性静态编译进二进制，
**无系统依赖**。

## 运行

```bash
# 最简：只做账户 API
./ocode-server --db ./data/ocode.db

# 完整：账户 API + PWA 托管 + opencode 反代
./ocode-server \
  --listen 0.0.0.0:8080 \
  --db ./data/ocode.db \
  --static ../pwa/dist \
  --opencode http://127.0.0.1:4096
```

### 参数

| 参数 | 环境变量 | 默认 | 说明 |
|---|---|---|---|
| `--listen` | `LISTEN` | `0.0.0.0:8080` | 监听地址 |
| `--db` | `DATABASE_PATH` | `./data/ocode.db` | SQLite 路径 |
| `--static` | `STATIC_DIR` | 无 | PWA 静态目录（`pwa/dist`） |
| `--opencode` | `OPENCODE_URL` | 无 | opencode 上游（启用反代） |
| `--tls-cert` / `--tls-key` | `TLS_CERT` / `TLS_KEY` | 无 | 内置 TLS（rustls），两者需同时提供 |
| `--secret-key` | `SECRET_KEY` | `your-secret-key-change-in-production` | JWT 密钥，**务必修改** |
| `--token-expire-minutes` | `ACCESS_TOKEN_EXPIRE_MINUTES` | `10080` | 令牌有效期（7 天） |
| `--redeem-member` / `--redeem-vip` | `REDEEM_MEMBER` / `REDEEM_VIP` | `MEMBER2025` / `VIP2025` | 兑换码 |
| `--cors-origins` | `CORS_ORIGINS` | `*` | 允许的跨域来源（逗号分隔） |
| `--oc-target-policy` | `OC_TARGET_POLICY` | `any` | 地址式转发准入：`any` / `private`（仅内网）/ `off` |

也支持 `.env` 文件（参考 `.env.example`）。

## 与旧 Python 版的关系

- **API 契约完全一致**：路径、请求/响应体、错误文案（`Username already exists`、
  `Incorrect username or password`、`Could not validate credentials`、`请输入兑换码`、
  `兑换码无效`、`已经是 {plan} 用户` …）逐字对齐，PWA 客户端无需任何改动。
- **数据可复用**：直接指向旧的 `opencode_harmony.db` 即可继续使用（表结构一致，
  `CREATE TABLE IF NOT EXISTS` 不会改动已有表）。口令散列沿用 **bcrypt cost 12**，
  旧用户的密码继续有效。
- **容器管理已移除**：不再有 Docker 编排相关代码与端点。

## 部署形态

```bash
# 单机：拷二进制 + dist 目录
scp server/target/release/ocode-server user@host:/usr/local/bin/
scp -r pwa/dist user@host:/srv/ocode-pwa

# systemd
[Unit]
Description=OCodeController Server
After=network.target

[Service]
ExecStart=/usr/local/bin/ocode-server --db /var/lib/ocode/ocode.db --static /srv/ocode-pwa --opencode http://127.0.0.1:4096
Environment=SECRET_KEY=<your-secret>
Environment=STATIC_DIR=/srv/ocode-pwa
Restart=always

[Install]
WantedBy=multi-user.target
```

TLS 建议交给 Caddy/Nginx（证书自动续期）；也可直接用 `--tls-cert/--tls-key` 内置 rustls。

## 与 opencode 一起跑（推荐）

```bash
opencode serve --port 4096        # 或 opencode service set remote true（公网隧道）
ocode-server --opencode http://127.0.0.1:4096 --static ../pwa/dist
```

PWA「我的」页只需填一个地址（默认为空，需自行填写）：
- 反代服务 / 后端 URL → `https://你的域名`

后端地址则填真实 opencode 地址（同源部署时就是 `https://你的域名`）。
这样页面、账户 API、opencode API 三者同源，无 CORS、无混合内容。

## 多上游：反代目标地址从哪来

PWA 请求 `https://反代/oc/<段>/<opencode 路径>`，`<段>` 有三种解析方式（按优先级）：

| `<段>` 形式 | 解析方式 | 凭据来源 | 需要登录/同步 |
|---|---|---|---|
| `base64url("http://host:port")` | **地址式**：纯转发到该地址 | 浏览器 `Authorization` 头，原样透传 | ❌ 不需要 |
| `--upstream <name>` 的名字 / `default` | 静态上游 | 服务端注入 `--credential` | ❌ 不需要 |
| 后端 id（如 `e2e-backend-001`） | 查 `backend_configs` 表 | 服务端注入登记的凭据 | ✅ 需要 |

### 地址式转发（推荐给"填个 http 地址就能用"的场景）

```
真实地址  http://192.168.2.158:4096
   ↓ base64url（无填充）
路径段    aHR0cDovLzE5Mi4xNjguMi4xNTg6NDA5Ng
   ↓
请求      https://反代/oc/aHR0cDovLzE5Mi4xNjguMi4xNTg6NDA5Ng/api/info
```

反代**不查表、不登录、不持凭据**，只把路径还原成目标地址后转发；
浏览器带来的 `Authorization: Basic …` 原样透传。PWA 侧无需感知：「我的」页填好
后端服务器地址（同一地址即账户服务器）后，后端地址仍填真实地址，
由传输层（`pwa/src/api/transport.ts`）按反代模式自动包装。

### 准入策略 `OC_TARGET_POLICY`

地址式转发意味着"任何能访问反代的人都能借它访问反代所在的网络"（SSRF 面）：

| 值 | 行为 |
|---|---|
| `any`（默认） | 允许任意 http(s) 目标 |
| `private` | 仅允许内网/回环地址（主机名须解析到内网）——**公网暴露时用这个** |
| `off` | 禁用地址式，只认静态名与后端 id |

### 三种"目标地址放哪"的取舍

| 方式 | 优点 | 代价 |
|---|---|---|
| **路径带 base64url 地址**（采用） | 无需登录/同步；客户端自持凭据，随时可连新机器 | SSRF 面（用 `OC_TARGET_POLICY` 收敛）；凭据在浏览器 |
| **路径带后端 id**（采用） | 凭据不出服务端；只能连已登记的后端，天然防 SSRF | 必须先登录并同步配置 |
| 自定义 Header（如 `X-Opencode-Target`） | 地址不落在访问日志的路径里 | 每次请求多一次 CORS 预检；凭据同样在浏览器 |

前两种都已实现；第三种没有额外价值（地址式已覆盖同一需求，且不产生预检开销）。

### 静态配置

```bash
ocode-server \
  --opencode http://127.0.0.1:4096 \            # 默认上游，对应 /oc/default
  --upstream nuc1=http://192.168.2.158:4096 \   # 具名上游，对应 /oc/nuc1
  --credential nuc1=opencode:123456 \            # 转发时注入 Basic 认证
```

也可用环境变量（逗号分隔）：`UPSTREAMS="nuc1=...,gpu=..."`、`CREDENTIALS="nuc1=opencode:123456"`。

上游清单：`GET /__upstreams`（返回 name / url / path，**不含凭据**）。

## 健康检查

```bash
curl http://127.0.0.1:8080/health         # {"status":"ok"}
curl http://127.0.0.1:8080/__upstreams    # 可用上游清单
```
