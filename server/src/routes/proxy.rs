// opencode 反代：/api/* 中不属于账户 API 的路径 → 上游 opencode
// 关键：SSE（/api/event）必须逐块透传，不缓冲。
use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;

use crate::AppState;

/// 不应转发的逐跳首部
fn is_hop_by_hop(name: &HeaderName) -> bool {
    matches!(
        name.as_str(),
        "connection" | "keep-alive" | "proxy-authenticate" | "proxy-authorization"
            | "te" | "trailer" | "transfer-encoding" | "upgrade" | "host" | "content-length"
    )
}

pub async fn proxy_to_opencode(state: crate::AppState, req: Request) -> Response {
    let method = req.method().clone();
    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|p| p.as_str().to_string())
        .unwrap_or_else(|| "/".to_string());

    // /oc/<name>/... → 路由到具名上游；其余 → 默认上游
    let (base, path_and_query) = match state.config.resolve_upstream(&path_and_query) {
        Some((base, tail)) => {
            let tail = if tail.is_empty() { "/".to_string() } else { format!("/{tail}") };
            let q = path_and_query
                .split_once('?')
                .map(|(_, q)| format!("?{q}"))
                .unwrap_or_default();
            (base, format!("{tail}{q}"))
        }
        None if path_and_query.starts_with("/oc/") => {
            // 具名上游未配置 → 明确报错，不静默落到默认上游
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({ "detail": "unknown upstream" })),
            )
                .into_response();
        }
        None => match state.config.opencode_base() {
            Some(base) => (base, path_and_query),
            None => {
                return (
                    StatusCode::BAD_GATEWAY,
                    axum::Json(serde_json::json!({ "detail": "opencode upstream not configured" })),
                )
                    .into_response();
            }
        },
    };

    let target = format!("{base}{path_and_query}");

    let (parts, body) = req.into_parts();
    let mut builder = state.client.request(method, &target);
    for (name, value) in parts.headers.iter() {
        if !is_hop_by_hop(name) {
            builder = builder.header(name, value.clone());
        }
    }
    let bytes = match axum::body::to_bytes(body, 32 * 1024 * 1024).await {
        Ok(b) => b,
        Err(e) => {
            tracing::error!(error = %e, "读取请求体失败");
            return (
                StatusCode::BAD_REQUEST,
                axum::Json(serde_json::json!({ "detail": "invalid request body" })),
            )
                .into_response();
        }
    };

    let upstream = match builder.body(bytes).send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!(error = %e, %target, "opencode 上游不可达");
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({ "detail": format!("opencode upstream unreachable: {e}") })),
            )
                .into_response();
        }
    };

    let status = upstream.status();
    let mut resp = Response::builder().status(status);
    for (name, value) in upstream.headers().iter() {
        if !is_hop_by_hop(name) {
            // content-length 由流式 body 决定，去掉上游的长度声明
            if name.as_str() != "content-length" {
                if let Ok(v) = HeaderValue::from_bytes(value.as_bytes()) {
                    resp = resp.header(name, v);
                }
            }
        }
    }

    // SSE 等流式响应：逐块透传，不缓冲
    let stream = upstream
        .bytes_stream()
        .map(|chunk| chunk.map_err(|e| std::io::Error::other(e)));
    let body = Body::from_stream(stream);

    resp.body(body).unwrap_or_else(|e| {
        tracing::error!(error = %e, "构造代理响应失败");
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            axum::Json(serde_json::json!({ "detail": "proxy error" })),
        )
            .into_response()
    })
}
