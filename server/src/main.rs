// ocode-server：账户 API + PWA 静态托管 + opencode 反代（单二进制）
mod auth;
mod config;
mod datetime;
mod db;
mod error;
mod models;
mod routes;
mod static_files;

use std::net::SocketAddr;

use axum::extract::DefaultBodyLimit;
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use clap::Parser;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;

use config::Config;
use db::Db;

#[derive(Clone)]
pub struct AppState {
    pub config: Config,
    pub db: Db,
    pub client: reqwest::Client,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    // .env（若存在）加载到环境变量
    let _ = dotenvy::dotenv();

    // rustls 加密提供者（ring）必须在任何 TLS 使用前装入进程默认位置
    if rustls::crypto::ring::default_provider().install_default().is_err() {
        tracing::warn!("rustls 加密提供者已安装过，继续");
    }

    let mut config = Config::parse();

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    // 反代密钥：文件 > 命令行 > 自动随机生成（默认即安全，而非"不配就不设防"）
    // （必须在日志初始化之后，否则这提示打不出来）
    let token = match (&config.proxy_token_file, &config.proxy_token) {
        (Some(path), _) => match std::fs::read_to_string(path) {
            Ok(t) => Some(t.trim().to_string()),
            Err(e) => {
                tracing::error!(path = %path.display(), error = %e, "读取反代密钥文件失败");
                None
            }
        },
        (None, Some(t)) => Some(t.trim().to_string()),
        (None, None) => {
            let t = format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            );
            tracing::warn!(
                "
================ 反代密钥（自动生成） ================
  {t}
  请复制到 PWA「我的 → 反代密钥」；
  也可用 --proxy-token / --proxy-token-file 固定此值。
======================================================"
            );
            Some(t)
        }
    };
    if let Some(t) = &token {
        if t.len() < 16 {
            tracing::warn!("反代密钥只有 {} 字符，建议至少 16 位", t.len());
        }
    }
    config.proxy_token = token;

    let db = Db::open(&config.db)?;

    // 关闭自动解压：响应原样透传（含 content-encoding），SSE 才不会被破坏
    let mut builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .pool_idle_timeout(std::time::Duration::from_secs(90));
    // 信任自签 https 上游：--upstream-ca（推荐）或 --insecure-upstream（跳过校验）
    for path in &config.upstream_cas {
        let path = path.trim();
        if path.is_empty() {
            continue;
        }
        let pem = std::fs::read(path).map_err(|e| {
            tracing::error!(path, error = %e, "读取上游 CA 证书失败");
            e
        })?;
        let cert = reqwest::Certificate::from_pem(&pem).map_err(|e| {
            tracing::error!(path, error = %e, "解析上游 CA 证书失败");
            e
        })?;
        tracing::info!(path, "已信任上游 CA 证书");
        builder = builder.add_root_certificate(cert);
    }
    if config.insecure_upstream {
        tracing::warn!("已启用 --insecure-upstream：上游 TLS 证书不做校验（仅限受控内网）");
        builder = builder.danger_accept_invalid_certs(true);
    }
    let client = builder.build()?;

    let state = AppState { config: config.clone(), db, client };

    let mut app = Router::new()
        .route("/health", get(health))
        .route("/__upstreams", get(upstreams))
        .merge(routes::account::router())
        .fallback(fallback)
        .layer(TraceLayer::new_for_http())
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .layer(cors_layer(&config));

    if let Some(dir) = config.static_dir.clone() {
        if !dir.exists() {
            tracing::warn!(dir = %dir.display(), "静态目录不存在，PWA 托管已禁用");
        } else {
            tracing::info!(dir = %dir.display(), "已启用 PWA 静态托管");
        }
    }

    let app = app.with_state(state);

    let addr = config.listen;
    tracing::info!(
        listen = %addr,
        db = %config.db.display(),
        static = ?config.static_dir,
        opencode = ?config.opencode,
        "ocode-server 启动"
    );

    match (&config.tls_cert, &config.tls_key) {
        (Some(cert), Some(key)) => {
            use axum_server::tls_rustls::RustlsConfig;
            let tls = RustlsConfig::from_pem_file(cert, key).await?;
            tracing::info!("已启用 TLS");
            axum_server::bind_rustls(addr, tls)
                .serve(app.into_make_service())
                .await?;
        }
        (None, None) => {
            let listener = tokio::net::TcpListener::bind(addr).await?;
            axum::serve(listener, app.into_make_service())
                .with_graceful_shutdown(shutdown_signal())
                .await?;
        }
        _ => {
            tracing::error!("--tls-cert 与 --tls-key 必须同时提供");
            std::process::exit(1);
        }
    }

    Ok(())
}

async fn health() -> impl IntoResponse {
    (StatusCode::OK, axum::Json(serde_json::json!({ "status": "ok" })))
}

/// 可用上游清单：PWA 可据此提示"后端地址"怎么填
async fn upstreams(
    axum::extract::State(state): axum::extract::State<AppState>,
) -> impl IntoResponse {
    let mut list: Vec<serde_json::Value> = state
        .config
        .upstream_map()
        .into_iter()
        .map(|(name, url)| serde_json::json!({ "name": name, "url": url, "path": format!("/oc/{name}") }))
        .collect();
    if let Some(default) = state.config.opencode_base() {
        list.push(serde_json::json!({ "name": "default", "url": default, "path": "/oc/default" }));
    }
    (StatusCode::OK, axum::Json(list))
}

/// 未匹配到显式路由的请求：
/// - opencode 的 API 路径 → 转发上游
/// - 其它 → PWA 静态文件（若配置了静态目录），未知路径回退 index.html（SPA 路由）
///
/// v2 的端点全部在 /api/ 下；v1（旧版 opencode）在裸路径上，故单独列出。
/// opencode 的 API 路径：只走 /oc/<name>/... 前缀。
///
/// 职责分离（两拨功能，前缀不同，互不混淆）：
/// - `/api/*` 是本服务自己的账户 API（登录、同步、配置）
/// - `/oc/*`  是转发给 opencode 的流量
/// 这样 opencode 将来新增 /api/* 端点也不会与账户 API 冲突。
fn is_opencode_path(path: &str) -> bool {
    path.starts_with("/oc/")
}

async fn fallback(
    axum::extract::State(state): axum::extract::State<AppState>,
    req: axum::extract::Request,
) -> Response {
    let path = req.uri().path().to_string();
    if is_opencode_path(&path) {
        return routes::proxy::proxy_to_opencode(state, req).await;
    }
    match &state.config.static_dir {
        Some(dir) if dir.exists() => {
            static_files::serve_static(dir.clone(), req.uri().clone()).await
        }
        _ => (
            StatusCode::NOT_FOUND,
            axum::Json(serde_json::json!({ "detail": "Not Found" })),
        )
            .into_response(),
    }
}

/// CORS：与旧版一致（回显来源 + 允许凭据）
/// 额外放行 `X-Proxy-Token`（反代访问密钥，请求头）与 `X-Proxy-Target` 兼容位
fn cors_layer(config: &Config) -> CorsLayer {
    let origins = config.cors_origin_list();
    let layer = CorsLayer::new()
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE, Method::PATCH, Method::OPTIONS])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::ACCEPT,
            header::HeaderName::from_static("x-proxy-token"),
        ])
        .allow_credentials(true)
        .max_age(std::time::Duration::from_secs(600));
    if origins.iter().any(|o| o == "*") {
        // 回显任意来源（与 Python 版 allow_origins=["*"] + credentials 的行为一致）
        layer.allow_origin(AllowOrigin::predicate(|_origin, _req| true))
    } else {
        let headers: Vec<HeaderValue> = origins
            .iter()
            .filter_map(|o| HeaderValue::from_str(o).ok())
            .collect();
        layer.allow_origin(headers)
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("收到退出信号，正在关闭");
}
