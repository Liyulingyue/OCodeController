// OCodeController 桌面应用（Tauri 壳）
//
// 设计要点：
// - **同进程**：axum 服务与窗口跑在同一个进程里，不 spawn 子进程
// - **绑定可切**：默认只监听回环（127.0.0.1:16801）；可在「我的」页切成 0.0.0.0，
//   让局域网内的手机 / 其他电脑用这个 exe 提供的 PWA + 反代
// - **窗口加载本机服务**：webview 打开 http://127.0.0.1:<port>，与 API 同源
//   → 浏览器那套限制（混合内容 / CORS / PNA / 证书信任）全部不适用
// - **真正的转发由 Rust 侧完成**：webview 只跟 127.0.0.1 说话，
//   去连用户的内网 opencode 的是 Rust 进程 → 无 CORS、无混合内容
// - **反代密钥**：局域网模式下必须有钥匙。密钥**不**写进页面（否则局域网任何设备
//   打开页面就拿到了），只能通过仅回环可访问的 GET /__desktop 取到 —— 于是
//   「桌面自己的窗口能看到密钥、局域网设备看不到」，密钥即邀请码。
//
// 配置落在 exe 同级 data/desktop.json（便携模式，随 exe 走）。
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::{ConnectInfo, Extension};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use ocode_server::config::Config;
use ocode_server::db::Db;
use ocode_server::{build_http_client, build_router, reqwest, AppState};
use serde::{Deserialize, Serialize};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::net::TcpListener;
use tokio::sync::{watch, RwLock};

// ---------------------------------------------------------------- 配置

/// 桌面端配置（持久化在 exe 同级 data/desktop.json）
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfig {
    /// "loopback"（仅本机可达）| "lan"（局域网可达）
    pub bind: String,
    /// 监听端口（0 = 随机）
    pub port: u16,
    /// 反代密钥（客户端须带 X-Proxy-Token 才能转发）
    pub proxy_token: String,
    /// 是否允许注册新账户
    pub allow_register: bool,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            bind: "loopback".to_string(),
            // 仅本机：端口随机（状态已存 data/，换端口不丢配置；随机还能避开端口占用）。
            // 局域网：listen_addr() 会把 0 兜底成 LAN_DEFAULT_PORT（固定，别人才找得到）
            port: 0,
            proxy_token: random_token(),
            allow_register: true,
        }
    }
}

/// 运行时信息（对外可见的部分；密钥只在 /__desktop 里给回环来源）
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    pub bind: String,
    /// 实际监听端口（局域网模式下也用它拼地址）
    pub port: u16,
    /// 配置里的端口（0 = 随机；面板输入框显示这个）
    pub configured_port: u16,
    pub allow_register: bool,
    pub local_url: String,
    pub lan_urls: Vec<String>,
}

/// /__desktop 的完整信息（含密钥，仅回环来源可见）
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSecret {
    #[serde(flatten)]
    pub info: DesktopInfo,
    pub proxy_token: String,
}

/// POST /__desktop 的补丁
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPatch {
    pub bind: Option<String>,
    pub port: Option<u16>,
    pub allow_register: Option<bool>,
    pub regenerate_token: Option<bool>,
}

fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn config_path() -> PathBuf {
    exe_dir().join("data").join("desktop.json")
}

fn load_config() -> DesktopConfig {
    let path = config_path();
    let cfg = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<DesktopConfig>(&s).ok())
        .unwrap_or_default();
    // 首次运行（或文件损坏）：写回一份
    if !path.exists() {
        let _ = std::fs::create_dir_all(path.parent().unwrap());
        let _ = save_config(&cfg);
    }
    cfg
}

fn save_config(cfg: &DesktopConfig) -> std::io::Result<()> {
    let path = config_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, serde_json::to_string_pretty(cfg).unwrap_or_default())
}

/// 32 位十六进制随机串（系统随机源）
fn random_token() -> String {
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        // 极端情况下退化为时间+pid 派生
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0);
        bytes[..8].copy_from_slice(&nanos.to_le_bytes());
        bytes[8..].copy_from_slice(&(std::process::id() as u64).to_le_bytes());
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// 本机在局域网里的 IPv4（用一次 UDP connect 取本机源地址，不发包）
fn lan_ips() -> Vec<Ipv4Addr> {
    let mut out = Vec::new();
    if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                if let IpAddr::V4(v4) = addr.ip() {
                    out.push(v4);
                }
            }
        }
    }
    out
}

fn listen_addr(cfg: &DesktopConfig) -> SocketAddr {
    let ip = if cfg.bind == "lan" { "0.0.0.0" } else { "127.0.0.1" };
    // 0 = 随机端口；局域网模式下必须固定端口，否则别人找不到你
    let port = if cfg.port == 0 && cfg.bind == "lan" {
        LAN_DEFAULT_PORT
    } else {
        cfg.port
    };
    format!("{ip}:{port}")
        .parse()
        .expect("监听地址合法")
}

/// 局域网模式下的默认端口（配置里填 0 时兜底）
const LAN_DEFAULT_PORT: u16 = 16801;

// ---------------------------------------------------------------- 控制通道

/// 桌面配置的控制通道：变更广播给服务循环
struct DesktopCtl {
    tx: watch::Sender<DesktopConfig>,
    cfg_path: PathBuf,
    info: Arc<RwLock<DesktopInfo>>,
    /// 前端 localStorage 的镜像（key → 原始值），落盘在 exe 同级 data/pwa-state.json。
    /// 浏览器存储按 origin（含端口）隔离，端口一变就"丢"数据 —— 这里做一份权威副本。
    state: Arc<RwLock<std::collections::BTreeMap<String, String>>>,
    state_path: PathBuf,
}

impl DesktopCtl {
    async fn info(&self) -> DesktopInfo {
        self.info.read().await.clone()
    }
}

/// PUT /__state 的请求体；value 为 null 表示删除该键
#[derive(Deserialize)]
struct StatePut {
    key: String,
    value: Option<String>,
}

/// 仅回环来源可访问：局域网设备不能读密钥、不能改配置
fn is_loopback(peer: SocketAddr) -> bool {
    peer.ip().is_loopback()
}

async fn desktop_get(
    Extension(ctl): Extension<Arc<DesktopCtl>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
) -> Response {
    if !is_loopback(peer) {
        return (StatusCode::FORBIDDEN, "仅本机可访问桌面配置").into_response();
    }
    let info = ctl.info().await;
    Json(DesktopSecret {
        info,
        proxy_token: ctl.tx.borrow().proxy_token.clone(),
    })
    .into_response()
}

async fn desktop_post(
    Extension(ctl): Extension<Arc<DesktopCtl>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Json(patch): Json<DesktopPatch>,
) -> Response {
    if !is_loopback(peer) {
        return (StatusCode::FORBIDDEN, "仅本机可修改桌面配置").into_response();
    }
    let mut cfg = ctl.tx.borrow().clone();
    if let Some(bind) = patch.bind {
        if bind != "loopback" && bind != "lan" {
            return (StatusCode::BAD_REQUEST, "bind 只能是 loopback 或 lan").into_response();
        }
        cfg.bind = bind;
    }
    if let Some(port) = patch.port {
        cfg.port = port;
    }
    if let Some(v) = patch.allow_register {
        cfg.allow_register = v;
    }
    if patch.regenerate_token.unwrap_or(false) {
        cfg.proxy_token = random_token();
    }
    if let Err(e) = std::fs::write(&ctl.cfg_path, serde_json::to_string_pretty(&cfg).unwrap_or_default()) {
        return (StatusCode::INTERNAL_SERVER_ERROR, format!("保存配置失败：{e}")).into_response();
    }
    // 广播 → 服务循环会重新绑定；等它生效再回最新信息（端口/绑定可能已变）
    let _ = ctl.tx.send(cfg.clone());
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    let mut current = ctl.info().await;
    while std::time::Instant::now() < deadline {
        current = ctl.info().await;
        if current.bind == cfg.bind && (cfg.port == 0 || current.port == cfg.port) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    Json(DesktopSecret {
        info: current,
        proxy_token: cfg.proxy_token,
    })
    .into_response()
}

/// GET /__state：返回 localStorage 镜像（仅回环可读）
async fn state_get(
    Extension(ctl): Extension<Arc<DesktopCtl>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
) -> Response {
    if !is_loopback(peer) {
        return (StatusCode::FORBIDDEN, "仅本机可访问桌面状态").into_response();
    }
    let map = ctl.state.read().await.clone();
    Json(map).into_response()
}

/// PUT /__state：写入/删除一个键，立即落盘
async fn state_put(
    Extension(ctl): Extension<Arc<DesktopCtl>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Json(body): Json<StatePut>,
) -> Response {
    if !is_loopback(peer) {
        return (StatusCode::FORBIDDEN, "仅本机可修改桌面状态").into_response();
    }
    {
        let mut map = ctl.state.write().await;
        match body.value {
            Some(v) => {
                map.insert(body.key, v);
            }
            None => {
                map.remove(&body.key);
            }
        }
        let json = serde_json::to_string(&*map).unwrap_or_else(|_| "{}".into());
        if let Err(e) = std::fs::write(&ctl.state_path, json) {
            return (StatusCode::INTERNAL_SERVER_ERROR, format!("保存状态失败：{e}")).into_response();
        }
    }
    Json(serde_json::json!({ "ok": true })).into_response()
}

/// 桌面专属路由（合并到服务端路由之上）
fn desktop_router(ctl: Arc<DesktopCtl>) -> Router {
    Router::new()
        .route("/__desktop", get(desktop_get).post(desktop_post))
        .route("/__state", get(state_get).put(state_put))
        .layer(axum::Extension(ctl))
}

// ---------------------------------------------------------------- 引导脚本

/// 注入前端的引导脚本：只告知"运行在桌面模式"与非敏感信息。
/// **不包含反代密钥** —— 否则局域网任何设备打开页面就拿到了。
fn bootstrap_script(info: &DesktopInfo) -> String {
    let payload = serde_json::json!({
        "bind": info.bind,
        "port": info.port,
        "allowRegister": info.allow_register,
        "localUrl": info.local_url,
        "lanUrls": info.lan_urls,
    });
    format!(
        "window.__OC_DESKTOP__ = true; window.__OC_DESKTOP_INFO__ = {payload};\
         (function(){{try{{\
var x=new XMLHttpRequest();x.open('GET','/__state',false);x.send(null);\
if(x.status===200){{var m=JSON.parse(x.responseText);for(var k in m){{\
if(Object.prototype.hasOwnProperty.call(m,k)&&localStorage.getItem(k)!==m[k])localStorage.setItem(k,m[k]);}}}}\
}}catch(e){{}}}})();"
    )
}

// ---------------------------------------------------------------- 服务循环

/// 启动/重启本机服务：配置变化（绑定方式/端口/密钥/注册开关）时重新绑定监听
async fn serve_loop(
    db: Db,
    client: reqwest::Client,
    frontend: PathBuf,
    mut rx: watch::Receiver<DesktopConfig>,
    ctl: Arc<DesktopCtl>,
    handle: tauri::AppHandle,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut last_good = rx.borrow().clone();
    let mut last_url = String::new();

    loop {
        let mut cfg = rx.borrow().clone();
        let want = listen_addr(&cfg);

        let listener = match TcpListener::bind(want).await {
            Ok(l) => l,
            Err(e) => {
                tracing::error!(addr = %want, error = %e, "绑定失败，回退到上一个配置");
                let fallback = last_good.clone();
                match TcpListener::bind(listen_addr(&fallback)).await {
                    Ok(l) => {
                        cfg = fallback;
                        l
                    }
                    Err(e2) => {
                        tracing::error!(error = %e2, "回退绑定也失败");
                        return Err(e2.into());
                    }
                }
            }
        };
        last_good = cfg.clone();

        let local = listener.local_addr()?;
        let port = local.port();
        // 只有监听 0.0.0.0 时局域网地址才真的可达，否则不展示（免得误导）
        let lan_urls: Vec<String> = if cfg.bind == "lan" {
            lan_ips()
                .iter()
                .map(|ip| format!("http://{ip}:{port}"))
                .collect()
        } else {
            Vec::new()
        };
        let info = DesktopInfo {
            bind: cfg.bind.clone(),
            port,
            configured_port: cfg.port,
            allow_register: cfg.allow_register,
            local_url: format!("http://127.0.0.1:{port}"),
            lan_urls: lan_urls.clone(),
        };
        *ctl.info.write().await = info.clone();

        // 组装状态：桌面模式下监听/来源/密钥/注册开关都按配置来
        let mut config = Config::desktop(
            exe_dir().join("data").join("ocode.db"),
            frontend.clone(),
        );
        config.listen = local;
        config.proxy_token = Some(cfg.proxy_token.clone());
        config.allow_register = cfg.allow_register;

        let state = AppState {
            config,
            db: db.clone(),
            client: client.clone(),
            bootstrap: Some(bootstrap_script(&info)),
        };
        let app = build_router(state).merge(desktop_router(ctl.clone()));

        // 端口变了 → 窗口要跳到新地址
        let url = format!("http://127.0.0.1:{port}");
        if url != last_url {
            last_url = url.clone();
            if let Some(w) = handle.get_webview_window("main") {
                if let Ok(parsed) = url.parse() {
                    let _ = w.navigate(parsed);
                }
            }
        }
        tracing::info!(%url, bind = %cfg.bind, lan = ?lan_urls, "本机服务已启动");

        let mut serve = tokio::spawn(async move {
            if let Err(e) = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await {
                tracing::error!(error = %e, "本机服务异常退出");
            }
        });

        tokio::select! {
            _ = &mut serve => break,
            _ = rx.changed() => {
                // 配置变了 → 中断旧监听（确保端口释放）→ 重新绑定
                serve.abort();
                let _ = serve.await;
            }
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- 入口

/// 编进二进制的 PWA 产物（构建时取自 pwa/dist）
static EMBEDDED_WEB: include_dir::Dir<'_> = include_dir::include_dir!("$CARGO_MANIFEST_DIR/../pwa/dist");

/// 把内嵌前端解包到 dir（每次启动都覆盖，保证和 exe 版本一致）
fn extract_embedded_web(dir: &std::path::Path) -> std::io::Result<()> {
    fn walk(node: &include_dir::Dir<'_>, base: &std::path::Path) -> std::io::Result<()> {
        for file in node.files() {
            let out = base.join(file.path());
            if let Some(parent) = out.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&out, file.contents())?;
        }
        for sub in node.dirs() {
            walk(sub, base)?;
        }
        Ok(())
    }
    walk(&EMBEDDED_WEB, dir)
}

/// 前端资源目录：优先 exe 同级 resources/，其次开发时的 ../pwa/dist，
/// 都没有就把内嵌的一份解包到 exe 同级 data/web —— 于是 exe 单文件拷到哪都能用
fn frontend_dir() -> PathBuf {
    let dir = exe_dir();
    let bundled = dir.join("resources");
    if bundled.join("index.html").exists() {
        return bundled;
    }
    let dev = dir.join("..").join("..").join("pwa").join("dist");
    if dev.join("index.html").exists() {
        return dev;
    }
    let web = dir.join("data").join("web");
    if let Err(e) = extract_embedded_web(&web) {
        tracing::error!(error = %e, "解包内嵌前端失败");
    }
    web
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();

            tauri::async_runtime::block_on(async {
                // 配置与控制通道
                let cfg = load_config();
                let (tx, rx) = watch::channel(cfg.clone());
                let info = Arc::new(RwLock::new(DesktopInfo {
                    bind: cfg.bind.clone(),
                    port: cfg.port,
                    configured_port: cfg.port,
                    allow_register: cfg.allow_register,
                    local_url: String::new(),
                    lan_urls: Vec::new(),
                }));
                let state_path = exe_dir().join("data").join("pwa-state.json");
                let state: std::collections::BTreeMap<String, String> = std::fs::read_to_string(&state_path)
                    .ok()
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_default();
                let ctl = Arc::new(DesktopCtl {
                    tx,
                    cfg_path: config_path(),
                    info,
                    state: Arc::new(RwLock::new(state)),
                    state_path,
                });

                // 数据与 HTTP 客户端
                let data_dir = exe_dir().join("data");
                let _ = std::fs::create_dir_all(&data_dir);
                let db = Db::open(&data_dir.join("ocode.db"))?;
                let client = build_http_client(&Config::desktop(
                    data_dir.join("ocode.db"),
                    frontend_dir(),
                ))?;

                // 先起服务（拿到端口），再开窗
                let frontend = frontend_dir();
                let ctl2 = ctl.clone();
                let handle2 = handle.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = serve_loop(db, client, frontend, rx, ctl2, handle2).await {
                        tracing::error!(error = %e, "本机服务循环退出");
                    }
                });

                // 等端口就绪
                let mut builder = None;
                for _ in 0..100 {
                    let info = ctl.info().await;
                    if !info.local_url.is_empty() {
                        builder = Some(info.local_url.clone());
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                }
                let url = builder.ok_or("本机服务启动超时")?;

                let mut win = WebviewWindowBuilder::new(&handle, "main", WebviewUrl::External(url.parse()?))
                    .title("OCodeController")
                    .inner_size(1180.0, 780.0)
                    .min_inner_size(480.0, 520.0)
                    .resizable(true);

                #[cfg(target_os = "windows")]
                {
                    win = win.decorations(true).shadow(true);
                }

                win.build()?;

                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
                Ok::<(), Box<dyn std::error::Error>>(())
            })
        })
        .run(tauri::generate_context!())
        .expect("error while running application");
}
