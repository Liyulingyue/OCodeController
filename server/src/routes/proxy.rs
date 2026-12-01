// opencode 反代：/api/* 中不属于账户 API 的路径 → 上游 opencode
// 关键：SSE（/api/event）必须逐块透传，不缓冲。
use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;

use crate::AppState;

/// 标准 base64（HTTP Basic 用）
fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in input.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n as usize & 63] as char } else { '=' });
    }
    out
}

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
    // 具名上游优先用静态配置 --upstream，其次查 backend_configs（云同步推来的后端），
    // 并注入该后端的 Basic 凭据 —— 反代只负责转发，不承担业务。
    let mut injected_auth: Option<(String, String)> = None;
    let (base, path_and_query) = match state.config.resolve_upstream(&path_and_query) {
        Some((base, tail)) => {
            // 静态上游若配置了凭据 → 转发时注入 Basic 认证
            if let Some(name) = path_and_query
                .strip_prefix("/oc/")
                .and_then(|r| r.split_once('/'))
                .map(|(n, _)| n.to_string())
            {
                if let Some((user, token)) = state.config.credential_for(&name) {
                    injected_auth = Some((user, token));
                }
            }
            let tail = if tail.is_empty() { "/".to_string() } else { format!("/{tail}") };
            let q = path_and_query
                .split_once('?')
                .map(|(_, q)| format!("?{q}"))
                .unwrap_or_default();
            (base, format!("{tail}{q}"))
        }
        None if path_and_query.starts_with("/oc/") => {
            let name = path_and_query
                .strip_prefix("/oc/")
                .and_then(|r| r.split_once('/'))
                .map(|(n, _)| n.to_string())
                .or_else(|| path_and_query.strip_prefix("/oc/").map(|n| n.to_string()))
                .unwrap_or_default();
            // 查该用户的已登记后端配置（云同步推来的 url + 凭据）
            let cfg = match state.db.find_config_by_id(&name) {
                Ok(c) => c,
                Err(e) => {
                    tracing::error!(error = %e, "查询后端配置失败");
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        axum::Json(serde_json::json!({ "detail": "database error" })),
                    )
                        .into_response();
                }
            };
            match cfg {
                Some(row) => {
                    if let Some(token) = row.auth_token.as_deref() {
                        let username = row.username.as_deref().unwrap_or("opencode");
                        injected_auth = Some((username.to_string(), token.to_string()));
                    }
                    let tail = path_and_query
                        .strip_prefix(&format!("/oc/{name}"))
                        .map(|t| if t.is_empty() { "/".to_string() } else { t.to_string() })
                        .unwrap_or_else(|| "/".to_string());
                    let (tail, q) = match tail.split_once('?') {
                        Some((t, q)) => (t.to_string(), format!("?{q}")),
                        None => (tail, String::new()),
                    };
                    let tail = if tail.starts_with('/') { tail } else { format!("/{tail}") };
                    (row.backend_url.trim_end_matches('/').to_string(), format!("{tail}{q}"))
                }
                None => {
                    return (
                        StatusCode::BAD_GATEWAY,
                        axum::Json(serde_json::json!({ "detail": "unknown upstream" })),
                    )
                        .into_response();
                }
            }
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
    // 上游配置了凭据 → 用它覆盖浏览器传来的 Authorization
    if let Some((username, token)) = injected_auth {
        let basic = base64_encode(format!("{username}:{token}").as_bytes());
        builder = builder.header(axum::http::header::AUTHORIZATION, format!("Basic {basic}"));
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
