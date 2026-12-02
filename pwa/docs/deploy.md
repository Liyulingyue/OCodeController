# 部署指南（PWA）

本文覆盖 PWA 客户端的本地开发、局域网使用与生产部署。协议细节见 [opencode-api.md](./opencode-api.md)。

## 架构

```
                  ┌───────────────────────────────┐
手机/电脑浏览器 ──→│ ocode-server（Rust 单二进制）   │
                  │  · /          → PWA 静态文件    │
                  │  · /api/*     → opencode       │
                  └───────┬───────────────┬────────┘
                          │ http(内网)    │ 同一进程
                          ▼               ▼
                   opencode serve    账户 API
                   (127.0.0.1:4096)  (JWT)
```

三个关键点：

1. **浏览器只看到 https** —— 反代到 opencode 的 http 跳发生在服务器内部，不受混合内容限制。
2. **同源 ⇒ 无跨域** —— PWA 与 opencode 同域后，不需要任何 CORS 配置。
3. **账户 API 与反代同进程** —— `server/` 同一二进制既提供账户 API，又转发 opencode，
   PWA 里「账户服务器地址」与「后端地址」填**同一个域名**即可。
   （也可以把 PWA 单独部署、用 Caddy 只做反代；此时账户服务器地址需填独立域名。）

## 本地开发

```bash
cd pwa
npm install
npm run dev -- --host          # http://localhost:5173
```

- 开发模式**不注册 Service Worker**（vite-plugin-pwa 的 `devOptions.enabled` 默认 false），
  因此浏览器不会出现"安装应用"提示，也无离线能力。
- 调试 opencode 时用 `http://localhost:5173` 访问 —— opencode 默认放行 `http://localhost:*`，
  **无需任何额外配置**即可直连内网 opencode（如 `http://192.168.2.158:4096`）。

## 局域网使用（手机）

PWA 与 opencode 不同源时，需要 opencode 显式放行来源：

```bash
opencode serve --port 4096 --cors http://192.168.2.109:5173
```

- `--cors` **可重复传**、**精确匹配 Origin**（协议+主机+端口，无末尾斜杠）、**不支持通配符**。
- 走局域网 IP 访问时，PWA **不是安全上下文** → Service Worker 无法注册 → 装不了应用、无离线。
  想要完整的 PWA 体验，请用下面的生产部署（https）。

## 生产部署

### 1. 构建 PWA

```bash
cd pwa
npm ci
npm run build                 # 产物在 pwa/dist/（含 manifest 与 Service Worker）
```

### 2. 启动 opencode

```bash
opencode serve --hostname 127.0.0.1 --port 4096
```

- 只监听回环地址即可（外部由反代访问），更安全。
- 新版 opencode **强制鉴权**：密码来自 `OPENCODE_PASSWORD`（或 `OPENCODE_SERVER_PASSWORD`），
  未设置时服务端会随机生成并打印 `server password <pw>`。该密码即 PWA 中"后端地址"旁的
  **鉴权 Token**，用户名固定 `opencode`。
- v2 鉴权走 HTTP Basic；**同源反代下不需要 `--cors`**。

### 3. 启动后端（Rust 单二进制，推荐）

`server/` 一个二进制同时做账户 API + PWA 托管 + opencode 反代：

```bash
cd server
cargo build --release
./target/release/ocode-server \
  --listen 0.0.0.0:8080 \
  --db ./data/ocode.db \
  --static ../pwa/dist \
  --opencode http://127.0.0.1:4096
```

TLS 可交给 Caddy/Nginx（证书自动续期），也可直接用 `--tls-cert/--tls-key` 内置 rustls。
参数与部署细节见 [server/README.md](../../server/README.md)。

<details>
<summary>备选：用 Caddy 单独做反代（PWA 与后端分开部署）</summary>

```caddy
ocode.yourdomain.com {
    root * /srv/ocode-pwa
    file_server
    try_files {path} /index.html          # React Router SPA 回退

    reverse_proxy /api/* 127.0.0.1:4096    # opencode API（同源 → 无 CORS / 无混合内容）
}
```

> Caddy 的 `reverse_proxy` 默认流式转发，**SSE（`/api/event`）无需额外配置**
> （若用 Nginx 需 `proxy_buffering off;` 且 `proxy_read_timeout` 调大）。
> 此时「账户服务器地址」需填独立域名（跨源调用，Rust 版默认回显任意 Origin）。

</details>

### 4. 在 PWA 中填写后端地址

后端地址填 **与 PWA 同源的域名**：`https://ocode.yourdomain.com`。
客户端会以 `/api/...` 路径访问（v2 协议约定），协议探测走 `/api/info` → 自动识别为 v2。
「账户服务器地址」同样填这个域名（Rust 版同源提供账户 API）。

多台机器各跑一个 opencode 时，给每台配一个子域名（如 `nuc1.yourdomain.com`），
在 PWA 里分别添加为多个后端即可。

### 5. 账户 API（可选，用于登录/云同步）

Rust 版 `server/` 已内置账户 API（`/api/auth/*`、`/api/sync`），与上面的反代同进程，
**无需额外部署**。PWA 里「我的 → 账户服务器」确认指向自己的域名即可。

不登录也能用全部核心功能（聊天、多后端管理、设置）；登录后额外获得配置跨设备同步。

<details>
<summary>旧 Python 版账户服务器（已归档于 legacy/OCodeControllerBackend）</summary>

```bash
cd legacy/OCodeControllerBackend
docker compose up -d          # 容器内 8111 → 主机 16081
```

已被 Rust 版取代，仅作参考。
</details>

再由同一个反代（或既有反代）以 https 暴露，例如 `ocodecontroller.yourdomain.com`。
PWA 的「反代服务 / 后端 URL」默认为空，需在「我的」页自行填写（不填则纯直连 opencode）。

## 容器管理（暂不实现）

容器/远程环境管理属于**后端事务性能力**，不是纯前端能做的事，因此不在 PWA v1 范围内。

后端现状（`OCodeControllerBackend/app/routers/containers.py`）：

| 端点 | 事务内容 |
|---|---|
| `POST /api/containers` | 校验套餐额度（free 0 / member 1 / vip 5）→ 分配端口对 → 生成凭据 → **只写库**（status=stopped，不建容器） |
| `POST /api/containers/{id}/start` | 重新生成凭据 → `docker run -d -p {port}:4096 -p {port+1}:8080` → 回写 container_id/凭据/URL → status=running（异常则 failed） |
| `POST /api/containers/{id}/stop` | `docker stop` + `docker rm` |
| `DELETE /api/containers/{id}` | stop → rm → 删记录 |

**为什么必须捆绑后端**：

1. 事务链跨 DB 记录、Docker 实际容器、凭据轮换、状态机（stopped→starting→running/failed），
   前端既无法编排也无法获知真实状态。
2. 容器化 opencode 的地址是 `http://{SERVER_HOST}:{随机端口}`（明文 http）。
   原生 App 访问它不受限，但 **HTTPS 的 PWA 会被混合内容拦截**。

**若将来要实现，后端需先补一条按容器反代的路由**（浏览器只看到同源 https）：

```
/api/proxy/{containerId}/*   →   http://127.0.0.1:{port}/*
```

补齐后，PWA 侧只需新增一个"远程环境"页调用既有 `/api/containers` 系列端点即可。

## 场景速查

| PWA 访问 | 后端地址 | 结果 |
|---|---|---|
| `http://localhost:5173` | `http://内网IP:4096` | ✅ 免配置（本机调试） |
| `http://内网IP:5173` | `http://内网IP:4096` | ⚠️ 需 `--cors <PWA源>`；无 SW/无离线 |
| `https://域名` | `https://域名`（同源反代） | ✅ **生产正解**：可安装、有离线、无跨域 |
| `https://pwa域名`（「我的」页填了后端服务器） | `http://内网IP:4096` | ✅ 自动包装为 `/oc/<base64url(地址)>`，http 后端也能用 |
| `https://域名` | `http://内网IP:4096`（未填后端服务器） | ❌ 混合内容，浏览器直接拦截 |

> 后端服务器地址填在「我的」页（它同时是账户服务器：注册登录 / 云同步 / 反代都走它）。
> 后端地址**照填真实地址**，无需手写 `/oc/…`；反代模式默认「自动」——
> 只有 https 页面访问 http 后端时才经服务器转发，切到「始终」则全部流量都走服务器。
> 若地址本身已是 `/oc/<名>` 形式（上游选择或云端同步来的），传输层会原样使用。

### 别名式访问（可读 URL + 服务端持凭据）

在「后端管理」里给后端起一个**别名**（字母/数字/`-`/`_`，≤32 字符），并点「使用别名访问」：

- 保存时应用会**先把这套配置推到服务器**完成登记（需已登录）
- 之后聊天流量走 `https://后端服务器/oc/<别名>/api/…`，URL 一眼认得出是哪台机器
- 反代按**账户 JWT** 识别用户、查表注入该后端的 opencode 凭据（浏览器的账户令牌不会转发给 opencode）
- 别人的别名访问不到（多用户隔离）；跨设备同步时别名一起同步

不填别名时走地址式（`/oc/<base64url(地址)>`）：无需登录，浏览器自带 opencode 凭据。

### 云同步的可配置项

「我的 → 云同步」面板（需先登录）：

| 项 | 取值 | 说明 |
|---|---|---|
| 同步方式 | 关闭 / 手动 / 自动 | 自动 = 本机配置变更后防抖上传 |
| 后端配置 | 开 / 关 | 地址、用户名、备注、别名 |
| 会话列表 | 开 / 关 | 标题、目录、绑定的后端 |
| 消息内容 | 开 / 关 | 历史消息正文（体积大、含隐私，**默认关闭**） |
| opencode 凭据 | 开 / 关 | 关掉则服务端不存密码 → **别名式访问将无法注入凭据** |
| 拉取策略 | 合并 / 覆盖 | 合并 = 只补本机缺的；覆盖 = 服务端覆盖本机同 id 项 |

面板上方会显示「将上传：N 个后端 · M 个会话 · K 条消息」，上传前可先看清楚。
单个后端可在「后端管理 → 配置」里关掉「参与云同步」，让它只留在本机。

### 反代密钥（必须配）

反代是"通向它能到达的一切"的门，所以密钥**默认就有**：

```bash
ocode-server                                  # 未配置 → 自动随机生成，启动日志打印
ocode-server --proxy-token <密钥>             # 或自己指定
ocode-server --proxy-token-file /run/secrets/proxy_token   # Docker/K8s secret
```

PWA 侧在「我的 → 反代服务 / 后端 URL → 反代密钥」填同一个值（请求带 `X-Proxy-Token` 头）。
**密钥不对 → 所有转发一律 401**，界面会直接显示「反代密钥错误或未提供」。

### 反代暴露到公网时

```bash
ocode-server --proxy-token <密钥> --oc-target-policy private --oc-deny-cidr 192.168.0.0/16
```
- `--oc-target-policy private`：只允许转发到内网/回环地址；云元数据地址（`169.254.169.254` 等）一律拒绝
- `--oc-deny-cidr`：把指定网段（例：自己的内网）也排除掉，避免反代被当成探内网的跳板
- 上游是自签 https 的 opencode：加 `--upstream-ca <ca.pem>`（需 CA 证书）或 `--insecure-upstream`

## 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| 「测试连通」报 `Failed to fetch` | CORS 未放行 | 看浏览器控制台的 CORS 报错；同源部署、或把反代模式切到「始终」 |
| 「测试连通」报 `Mixed Content` | HTTPS 页面请求 http 接口 | 在「我的」页填后端服务器地址（自动走 `/oc/<base64url>`） |
| 反代返回 403 `目标不是内网地址` | 后端开了 `OC_TARGET_POLICY=private`，目标解析到公网 | 改用内网地址，或把策略调回 `any` |
| 反代返回 502 `unknown upstream` | 段既不是 base64url 地址，也不是静态名/后端 id | 检查后端地址是否被截断；或该 id 未同步到服务端 |
| 地址栏没有「安装」图标 | Service Worker 未注册 | 非安全上下文（用 localhost 或 https）；dev 模式需 `npm run build && npm run preview` |
| 装了应用但离线打不开 | SW 未缓存 app shell | 确认部署的是 `npm run build` 产物而非 dev server |
| 请求 401 | opencode 强制鉴权 | 填入启动日志里的 `server password`；用户名 `opencode` |
| 聊天一直「思考中…」 | 未连上事件流 | 看顶栏是否显示「未连接事件流」；检查反代是否缓冲了 SSE |
| 顶部提示「未连接事件流」 | SSE 握手失败 | 检查反代超时与缓冲设置（Nginx 需 `proxy_buffering off`） |
