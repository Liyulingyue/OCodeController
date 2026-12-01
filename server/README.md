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
| `/oc/*` | **反代**（转发 opencode） | `/oc/<name>/*` → 对应上游的 opencode API |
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

PWA 中两个地址都填 PWA 自身的地址：
- 账户服务器地址 → `https://你的域名`
- 后端地址 → `https://你的域名`

这样页面、账户 API、opencode API 三者同源，无 CORS、无混合内容。

## 多上游：一个反代连多个 opencode

`--upstream name=url` 可重复传，为每个 opencode 起一个名字；
`--credential name=user:token` 可选，**转发时由服务端注入 Basic 认证，浏览器无需持有密码**：

```bash
ocode-server \
  --opencode http://127.0.0.1:4096 \            # 默认上游，对应 /api/*
  --upstream nuc1=http://192.168.2.158:4096 \
  --credential nuc1=opencode:123456 \
  --upstream gpu=http://10.0.0.5:4096
```

PWA 中添加后端时，后端地址填：

| 后端地址 | 连到 |
|---|---|
| `https://你的域名/oc/default` | 默认上游（`--opencode`） |
| `https://你的域名/oc/nuc1` | 名为 nuc1 的上游（凭据由反代注入） |
| `https://你的域名/oc/gpu` | 名为 gpu 的上游 |
| `http://192.168.x.x:4096` | 直连（不经反代，需目标放行 CORS） |

**为什么这样能连到任意 opencode**：浏览器始终只与你的域名同源，
CORS / 混合内容 / Private Network Access 三者均不参与，由服务端代为转发
（服务端到上游是普通 http 请求，不受浏览器策略约束）。

上游清单：`GET /__upstreams`（返回 name / url / path，**不含凭据**）。
未配置的具名上游返回 502 `unknown upstream`。

> 若上游由用户自己管理（多用户场景），服务端也可按 `/oc/<后端id>` 查
> `backend_configs`（云同步推来的 url + 凭据）转发，同样无需浏览器持有密码。

## 健康检查

```bash
curl http://127.0.0.1:8080/health         # {"status":"ok"}
curl http://127.0.0.1:8080/__upstreams    # 可用上游清单
```
