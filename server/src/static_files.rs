// PWA 静态托管：--static 指定的目录，未知路径回退到 index.html（SPA 路由）
use std::path::{Component, Path, PathBuf};

use axum::body::Body;
use axum::http::{header, HeaderValue, StatusCode, Uri};
use axum::response::{IntoResponse, Response};

/// 依据扩展名推断 Content-Type
fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "webmanifest" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "txt" | "map" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// 把 URL 路径安全地映射到目录内的文件（拒绝 .. 穿越）
fn resolve(root: &Path, uri: &Uri) -> Option<PathBuf> {
    let mut p = root.to_path_buf();
    for comp in uri.path().split('/') {
        if comp.is_empty() || comp == "." {
            continue;
        }
        if comp == ".." {
            return None;
        }
        p.push(Component::Normal(comp.as_ref()));
    }
    Some(p)
}

/// 往 index.html 的 <head> 后注入一段脚本（桌面壳用它告知前端"运行在桌面模式"）
fn inject_bootstrap(html: &str, script: &str) -> String {
    let tag = format!("<script>{}</script>", script);
    match html.find("<head>") {
        Some(idx) => {
            let at = idx + "<head>".len();
            let mut out = String::with_capacity(html.len() + tag.len());
            out.push_str(&html[..at]);
            out.push_str(&tag);
            out.push_str(&html[at..]);
            out
        }
        // 没有 <head>（异常构建）→ 退到最前面注入
        None => format!("{}{}", tag, html),
    }
}

pub async fn serve_static(root: std::path::PathBuf, uri: Uri, bootstrap: Option<&str>) -> Response {
    let candidate = resolve(&root, &uri);

    if let Some(path) = candidate {
        if path.is_file() {
            if let Ok(data) = tokio::fs::read(&path).await {
                let ct = content_type(&path);
                // index.html 需要注入引导脚本（其它静态资源原样返回）
                if ct.starts_with("text/html") {
                    if let Some(script) = bootstrap {
                        let html = String::from_utf8_lossy(&data).to_string();
                        return Response::builder()
                            .status(StatusCode::OK)
                            .header(header::CONTENT_TYPE, ct)
                            .header(header::CACHE_CONTROL, "no-cache")
                            .body(Body::from(inject_bootstrap(&html, script)))
                            .unwrap();
                    }
                }
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, ct)
                    .header(header::CACHE_CONTROL, "no-cache")
                    .body(Body::from(data))
                    .unwrap();
            }
        }
    }

    // SPA 回退：任何未命中的路径都返回 index.html
    let index = root.join("index.html");
    match tokio::fs::read(&index).await {
        Ok(data) => {
            let html = String::from_utf8_lossy(&data).to_string();
            let html = match bootstrap {
                Some(script) => inject_bootstrap(&html, script),
                None => html,
            };
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
                .header(header::CACHE_CONTROL, "no-cache")
                .body(Body::from(html))
                .unwrap()
        }
        Err(_) => (
            StatusCode::NOT_FOUND,
            axum::Json(serde_json::json!({ "detail": "Not Found" })),
        )
            .into_response(),
    }
}

/// 预构建的静态文件处理器（避免每请求克隆 PathBuf）
#[derive(Clone)]
pub struct StaticFiles {
    root: std::path::PathBuf,
}

impl StaticFiles {
    pub fn new(root: impl Into<std::path::PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub async fn serve(&self, uri: Uri, bootstrap: Option<&str>) -> Response {
        serve_static(self.root.clone(), uri, bootstrap).await
    }
}
