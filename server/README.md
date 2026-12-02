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
| `--proxy-token` | `PROXY_TOKEN` | 无 | 反代密钥（`X-Proxy-Token` 头）；不配则不做门禁 |
| `--proxy-token-file` | `PROXY_TOKEN_FILE` | 无 | 从文件读反代密钥（Docker/K8s secret） |
| `--oc-deny-cidr` | `OC_DENY_CIDR` | 无 | 禁止转发的网段（CIDR，逗号分隔） |
| `--upstream-ca` | `UPSTREAM_CAS` | 无 | 信任自签 CA（PEM，可重复/逗号分隔） |
| `--insecure-upstream` | `INSECURE_UPSTREAM` | `false` | 跳过上游 TLS 校验（仅限受控内网） |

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

PWA 请求 `https://反代/oc/<段>/<opencode 路径>`，`<段>` 有四种解析方式（按优先级）：

| `<段>` 形式 | 解析方式 | 凭据来源 | 认证要求 |
|---|---|---|---|
| `base64url("http://host:port")` | **地址式**：纯转发到该地址 | 浏览器 `Authorization: Basic`，原样透传 | 配了 `--proxy-token` 时需带 `X-Proxy-Token` |
| `--upstream <name>` 的名字 / `default` | 静态上游 | 服务端注入 `--credential` | 同上 |
| **别名**（用户自定义，如 `nuc1`） | 查 `backend_configs`（`user_id` + `alias`） | 服务端注入登记的凭据 | **账户 JWT**（`Authorization: Bearer …`） |
| 后端 id（UUID） | 同上（按 id 查） | 同上 | 同上 |

### 地址式转发（"填个 http 地址就能用"）

```
真实地址  http://192.168.2.158:4096
   ↓ base64url（无填充）
路径段    aHR0cDovLzE5Mi4xNjguMi4xNTg6NDA5Ng
   ↓
请求      https://反代/oc/aHR0cDovLzE5Mi4xNjguMi4xNTg6NDA5Ng/api/info
```

反代**不查表、不持凭据**，只把路径还原成目标地址后转发；浏览器带来的
`Authorization: Basic …` 原样透传。PWA 侧无需感知：「我的」页填好后端服务器地址
（同一地址即账户服务器）后，后端地址仍填真实地址，由传输层
（`pwa/src/api/transport.ts`）按反代模式自动包装。

### 别名式转发（多用户 / 可读 URL）

用户给每个后端起一个**别名**（字母/数字/`-`/`_`，≤32 字符，用户内唯一），
经 `PUT /api/sync` 登记到服务端后即可用可读路径访问：

```
POST https://反代/oc/nuc1/api/session/xxx/message
Authorization: Bearer <账户 JWT>
```

反代据此：
1. 验 JWT → 得到 `user_id`
2. 查 `backend_configs WHERE user_id = ? AND alias = 'nuc1'`（查不到再按 id 查）
3. 注入 `Authorization: Basic …`（用登记的凭据），**客户端的 Bearer 令牌不会转发给 opencode**

好处：URL 可读、多用户天然隔离（别人的别名查不到）、凭据以服务端为准。
PWA 侧：后端管理里填别名并勾选「使用别名访问」→ 保存时先把配置推到服务端完成登记。

### 准入策略 `OC_TARGET_POLICY`

地址式转发意味着"任何能访问反代的人都能借它访问反代所在的网络"（SSRF 面）：

| 值 | 行为 |
|---|---|
| `any`（默认） | 允许任意 http(s) 目标 |
| `private` | 仅允许内网/回环地址（主机名须解析到内网）——**公网暴露时用这个** |
| `off` | 禁用地址式，只认静态名、别名与后端 id |

另外，**所有模式都禁止转发到云元数据地址**（`169.254.169.254`、`fd00:ec2::254`、
`100.100.100.200`、`metadata.google.internal` 等）——否则等于把服务器的 IAM 凭据送人。

### 反代密钥（这台反代的"钥匙"）

**反代与普通服务不同**：普通服务被攻击只影响它自己，而反代**通向它能到达的一切**——
地址式转发一旦无门槛，别人就能借你的服务器去访问你的内网、你的云元数据端点。
所以可以给这台反代配一把"钥匙"：**知道反代地址没用，还得知道密钥**。

| 来源 | 说明 |
|---|---|
| `--proxy-token-file <path>` | 密钥文件（Docker/K8s secret 友好），**优先级最高** |
| `--proxy-token <KEY>` / `PROXY_TOKEN` | 直接指定 |
| **不配** | **不做门禁**（任何知道反代地址的人都能转发）→ 启动日志会告警提醒 |

```bash
ocode-server --proxy-token "$(openssl rand -hex 24)"     # 推荐
PROXY_TOKEN=... ocode-server                             # 环境变量
ocode-server --proxy-token-file /run/secrets/proxy_token # secret 文件
```

**所有转发模式一律校验**（地址式 / 静态上游 / 别名 / id），请求须带
`X-Proxy-Token: <密钥>`，否则一律 401（恒定时间比较，防时序侧信道）。
密钥不对 → 服务端回 `{"detail":"反代密钥错误或未提供（X-Proxy-Token）"}`，
PWA 会把这句话直接显示出来。

> 密钥是**服务级入场券**，账户 JWT 是**用户级权限**——两层锁各管各的：
> 密钥决定"能不能用这台反代"，JWT 决定"能用你的哪些后端"。

### 禁止网段 `--oc-deny-cidr`

公网部署时，把自己的内网显式排除在反代之外（防被别人当跳板探内网）：

```bash
ocode-server --oc-deny-cidr 192.168.0.0/16,10.0.0.0/8
```

命中则 403 `目标在禁止网段内`。主机名会先 DNS 解析再逐 IP 判定。
（云元数据地址 `169.254.169.254` 等**无论配置什么都拒绝**。）

### 上游是自签 https 时

反代访问上游是**服务器侧**行为，不受浏览器证书信任约束——只要反代信任该 CA：

```bash
ocode-server --upstream-ca /path/to/ca.pem        # 信任自签 CA（推荐）
ocode-server --insecure-upstream                   # 跳过校验（仅限受控内网）
```

> ⚠️ **`--upstream-ca` 需要的是 CA 证书**（`basicConstraints=CA:TRUE`）。
> 直接 `openssl req -x509` 生成的自签**叶证书**不能作为信任锚点（rustls 拒绝），
> 这种情况请改用 `--insecure-upstream`，或用 CA 重新签发。

### 三种"目标地址放哪"的取舍

| 方式 | 优点 | 代价 |
|---|---|---|
| **路径带 base64url 地址**（采用） | 无需登录/同步；客户端自持凭据，随时可连新机器 | SSRF 面（用 `OC_TARGET_POLICY` + `--proxy-token` 收敛）；凭据在浏览器 |
| **路径带别名**（采用） | URL 可读；凭据以服务端为准；多用户隔离 | 需登录并同步登记 |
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

## 云同步的数据范围

`PUT /api/sync` 是**全量替换**语义，客户端决定传什么：

| 段 | 内容 | 缺省行为 |
|---|---|---|
| `backends` | 后端配置（地址/用户名/凭据/备注/别名） | 必传（空数组 = 清空） |
| `sessions` | 会话元数据（标题/目录/绑定的后端/远程会话 id） | 必传（空数组 = 清空） |
| `messages` | **可选**：会话消息内容（JSON 数组） | **不传 → 服务端不动已有消息**（老客户端兼容） |

客户端侧由「我的 → 云同步」面板控制：同步方式（关闭/手动/自动）、同步内容
（后端 / 会话 / 消息）、是否上传 opencode 凭据、拉取策略（合并 / 覆盖）。
凭据不上传时服务端无从注入 → 别名式访问不可用（界面会提示）。

## 健康检查

```bash
curl http://127.0.0.1:8080/health         # {"status":"ok"}
curl http://127.0.0.1:8080/__upstreams    # 可用上游清单
```
