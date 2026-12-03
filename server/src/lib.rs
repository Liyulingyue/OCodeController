// ocode-server 库：账户 API + PWA 静态托管 + opencode 反代
//
// 同一份代码有两种宿主：
//  - bin（`ocode-server`）：命令行独立进程，监听配置里的地址
//  - desktop（Tauri 壳）：同进程内起在 127.0.0.1:随机端口，窗口加载它
// 因此这里只暴露"组装 Router"与"构造状态"，监听/CLI 都留给各自的宿主。
pub use reqwest;

pub mod auth;
pub mod config;
pub mod datetime;
pub mod db;
pub mod error;
pub mod models;
pub mod routes;
pub mod static_files;

use axum::extract::DefaultBodyLimit;
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;

use config::Config;
use db::Db;

#[derive(Clone)]
pub struct AppState {
    pub config: Config,
    pub db: Db,
    pub client: reqwest::Client,
    /// 注入到 index.html 的引导脚本（桌面壳用它告知前端运行模式）
    pub bootstrap: Option<String>,
}

/// 构造 HTTP 客户端（关闭自动解压以原样透传 SSE；可信任自签上游 CA）
pub fn build_http_client(config: &Config) -> Result<reqwest::Client, Box<dyn std::error::Error>> {
    let mut builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .pool_idle_timeout(std::time::Duration::from_secs(90));
    for path in &config.upstream_cas {
        let path = path.trim();
        if path.is_empty() {
            continue;
        }
        let pem = std::fs::read(path)?;
        builder = builder.add_root_certificate(reqwest::Certificate::from_pem(&pem)?);
    }
    if config.insecure_upstream {
        builder = builder.danger_accept_invalid_certs(true);
    }
    Ok(builder.build()?)
}

/// 组装完整路由（账户 API + 反代 + 静态托管）
pub fn build_router(state: AppState) -> Router {
    let config = state.config.clone();
    Router::new()
        .route("/health", get(health))
        .route("/__upstreams", get(upstreams))
        .merge(routes::account::router())
        .fallback(fallback)
        .layer(TraceLayer::new_for_http())
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .layer(cors_layer(&config))
        .with_state(state)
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
/// - /oc/*  → 转发 opencode
/// - 其它  → PWA 静态文件（若配置了静态目录），未知路径回退 index.html（SPA 路由）
///
/// 职责分离（两拨功能，前缀不同，互不混淆）：
/// - `/api/*` 是本服务自己的账户 API（登录、同步、配置）
/// - `/oc/*`  是转发给 opencode 的流量
/// 这样 opencode 将来新增 /api/* 端点也不会与账户 API 冲突。
async fn fallback(
    axum::extract::State(state): axum::extract::State<AppState>,
    req: axum::extract::Request,
) -> Response {
    let path = req.uri().path().to_string();
    if path.starts_with("/oc/") {
        return routes::proxy::proxy_to_opencode(state, req).await;
    }
    match &state.config.static_dir {
        Some(dir) if dir.exists() => {
            static_files::serve_static(
                dir.clone(),
                req.uri().clone(),
                state.bootstrap.as_deref(),
            )
            .await
        }
        _ => (
            StatusCode::NOT_FOUND,
            axum::Json(serde_json::json!({ "detail": "Not Found" })),
        )
            .into_response(),
    }
}

/// CORS：与旧版一致（回显来源 + 允许凭据）
/// 额外放行 `X-Proxy-Token`（反代访问密钥，请求头）
pub fn cors_layer(config: &Config) -> CorsLayer {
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
