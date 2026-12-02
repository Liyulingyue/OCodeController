// opencode 反代：/oc/<段>/... → 上游 opencode
// 关键：SSE（/api/event）必须逐块透传，不缓冲。
//
// /oc/<段> 的三种解析方式（按优先级）：
//   ① 地址式：段是 base64url("http://host:port") → 纯转发，凭据由客户端自带
//   ② 静态名：--upstream <name> / --opencode（对应 default）→ 服务端注入 --credential
//   ③ 用户后端：别名或 id → 查 backend_configs → 服务端注入登记的凭据
//      （③ 必须带账户 JWT：Authorization: Bearer …，据此定位用户，只能访问自己的后端）
//
// 门禁：
//   - ①② 若配置了 --proxy-token，请求必须带 `X-Proxy-Token`（防开放代理）
//   - ③ 用账户 JWT 验证身份（天然限权，无需 proxy-token）
//   - 任何模式都禁止转发到云元数据地址（169.254.169.254 等），避免凭据被套取
use std::net::IpAddr;

use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;

use crate::config::TargetPolicy;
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

/// base64 / base64url 解码（容忍缺省填充；路径段里 `+/` 与 `-_` 都接受）
fn base64_decode(input: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => (c - b'A') as u32,
            b'a'..=b'z' => (c - b'a') as u32 + 26,
            b'0'..=b'9' => (c - b'0') as u32 + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        })
    }
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0u32;
    for &c in input.as_bytes() {
        if c == b'=' {
            continue;
        }
        buf = (buf << 6) | val(c)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Some(out)
}

/// 若路径段是 base64url(目标地址)，解出目标地址
fn decode_target_segment(seg: &str) -> Option<String> {
    if seg.len() < 10 {
        return None; // 太短不可能是地址
    }
    let text = String::from_utf8(base64_decode(seg)?).ok()?;
    let text = text.trim_end_matches('/');
    if text.starts_with("http://") || text.starts_with("https://") {
        Some(text.to_string())
    } else {
        None
    }
}

fn json_error(status: StatusCode, detail: impl Into<String>) -> Response {
    (status, axum::Json(serde_json::json!({ "detail": detail.into() }))).into_response()
}

/// 拆解 /oc/<段>/<路径>?<查询>
fn split_oc_path(path_and_query: &str) -> Option<(String, String, String)> {
    let rest = path_and_query.strip_prefix("/oc/")?;
    let (seg, tail) = match rest.split_once('/') {
        Some((s, t)) => (s.to_string(), format!("/{t}")),
        None => (rest.to_string(), String::new()),
    };
    let (tail_path, query) = match tail.split_once('?') {
        Some((p, q)) => (p.to_string(), format!("?{q}")),
        None => (tail, String::new()),
    };
    let tail_path = if tail_path.is_empty() { "/".to_string() } else { tail_path };
    Some((seg, tail_path, query))
}

/// 从 URL 取 host 与端口（够用的手写解析，不引 url crate）
fn host_port(url: &str) -> Option<(String, u16)> {
    let rest = url.split_once("://")?.1;
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit('@').next()?; // 去掉 userinfo
    let https = url.starts_with("https://");
    let (host, port) = if let Some(v6) = authority.strip_prefix('[') {
        let (h, tail) = v6.split_once(']')?;
        (h.to_string(), tail.strip_prefix(':').and_then(|p| p.parse().ok()))
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) if !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()) => {
                (h.to_string(), p.parse().ok())
            }
            _ => (authority.to_string(), None),
        }
    };
    if host.is_empty() {
        return None;
    }
    Some((host, port.unwrap_or(if https { 443 } else { 80 })))
}

fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || (o[0] == 100 && (64..128).contains(&o[1])) // CGNAT 100.64/10
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || (s[0] & 0xfe00) == 0xfc00 // fc00::/7 唯一本地
                || (s[0] & 0xffc0) == 0xfe80 // fe80::/10 链路本地
                || v6.to_ipv4_mapped()
                    .map(|v4| is_private_ip(IpAddr::V4(v4)))
                    .unwrap_or(false)
        }
    }
}

/// 目标是否为内网/回环地址（主机名则要求解析结果全部落在内网）
async fn is_private_target(url: &str) -> bool {
    let Some((host, port)) = host_port(url) else {
        return false;
    };
    if let Ok(ip) = host.parse::<IpAddr>() {
        return is_private_ip(ip);
    }
    let resolved = tokio::net::lookup_host((host.as_str(), port)).await;
    match resolved {
        Ok(addrs) => {
            let ips: Vec<IpAddr> = addrs.map(|a| a.ip()).collect();
            !ips.is_empty() && ips.iter().all(|ip| is_private_ip(*ip))
        }
        Err(_) => false,
    }
}

/// 云元数据端点：反代绝不能代取（否则等于把服务器的 IAM 凭据送人）
fn is_metadata_target(url: &str) -> bool {
    let Some((host, _)) = host_port(url) else {
        return false;
    };
    let h = host.trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase();
    matches!(
        h.as_str(),
        "169.254.169.254"   // AWS / Azure / GCP / OpenStack
            | "169.254.170.2" // AWS ECS 任务元数据
            | "fd00:ec2::254"  // AWS IMDSv6
            | "100.100.100.200" // 阿里云
            | "metadata.google.internal"
            | "metadata.goog"
    )
}

/// 恒定时间比较（避免密钥比较的时序侧信道）
fn constant_time_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

/// 请求里携带的身份信息
#[derive(Debug, Default, Clone)]
struct RequestAuth {
    /// `Authorization: Bearer …` 里的账户令牌（别名式用）
    bearer: Option<String>,
    /// `X-Proxy-Token` 里的反代访问密钥
    proxy_token: Option<String>,
}

fn parse_auth(headers: &HeaderMap) -> RequestAuth {
    let authorization = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok());
    let bearer = authorization
        .and_then(|a| a.strip_prefix("Bearer "))
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty());
    let proxy_token = headers
        .get("x-proxy-token")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    RequestAuth { bearer, proxy_token }
}

/// 解析出的上游目标
struct Target {
    base: String,
    path: String,
    /// 注入给上游的凭据（覆盖客户端带来的 Authorization）
    inject: Option<(String, String)>,
    /// 转发前是否移除客户端的 Authorization 头
    /// （Bearer 身份令牌不能泄露给 opencode）
    strip_auth: bool,
}

/// 反代门禁：这台反代是一扇"通向它能到达的一切"的门，必须有钥匙。
/// 密钥来源：--proxy-token-file > --proxy-token > 启动时自动生成（默认即安全）。
/// 所有模式（地址式 / 静态上游 / 别名 / id）一律校验。
fn check_proxy_token(state: &AppState, auth: &RequestAuth) -> Result<(), Response> {
    match state.config.proxy_token() {
        Some(expected) => {
            let given = auth.proxy_token.as_deref().unwrap_or("");
            if !constant_time_eq(given, expected) {
                return Err(json_error(
                    StatusCode::UNAUTHORIZED,
                    "反代密钥错误或未提供（X-Proxy-Token）",
                ));
            }
            Ok(())
        }
        // 未配置密钥 → 不做门禁（由部署者自行决定是否启用）
        None => Ok(()),
    }
}

/// 目标是否落在 --oc-deny-cidr 禁止的网段（用于把"自己的内网"排除在反代之外）
async fn is_denied_target(state: &AppState, url: &str) -> bool {
    let cidrs = state.config.deny_cidrs();
    if cidrs.is_empty() {
        return false;
    }
    let Some((host, port)) = host_port(url) else {
        return false;
    };
    let ips: Vec<IpAddr> = if let Ok(ip) = host.parse::<IpAddr>() {
        vec![ip]
    } else {
        let resolved = tokio::net::lookup_host((host.as_str(), port)).await;
        match resolved {
            Ok(addrs) => addrs.map(|a| a.ip()).collect(),
            Err(_) => Vec::new(),
        }
    };
    ips.iter().any(|ip| cidrs.iter().any(|c| c.contains(ip)))
}

/// 解析 /oc/<段> → 上游目标
async fn resolve_target(
    state: &AppState,
    path_and_query: &str,
    auth: &RequestAuth,
) -> Result<Target, Response> {
    // 门禁：这台反代的所有转发都要钥匙
    check_proxy_token(state, auth)?;

    let Some((seg, tail_path, query)) = split_oc_path(path_and_query) else {
        // 非 /oc/ 前缀 → 默认上游（管理员配置）
        return match state.config.opencode_base() {
            Some(base) => Ok(Target {
                base,
                path: path_and_query.to_string(),
                inject: None,
                strip_auth: false,
            }),
            None => Err(json_error(
                StatusCode::BAD_GATEWAY,
                "opencode upstream not configured",
            )),
        };
    };
    let path = format!("{tail_path}{query}");

    // ① 地址式转发：段 = base64url(目标地址)。反代只做传输，凭据由客户端自带。
    if let Some(target) = decode_target_segment(&seg) {
        match state.config.target_policy() {
            TargetPolicy::Off => {
                return Err(json_error(
                    StatusCode::FORBIDDEN,
                    "地址式转发已禁用（OC_TARGET_POLICY=off）",
                ))
            }
            TargetPolicy::Private if !is_private_target(&target).await => {
                return Err(json_error(
                    StatusCode::FORBIDDEN,
                    format!(
                        "目标不在允许网段内，已拒绝（OC_TARGET_POLICY=private）：{target}。\
                         若要转发到公网地址，把该策略改为 any；\
                         若是内网 opencode，请填它的内网地址。"
                    ),
                ))
            }
            _ => {}
        }
        if is_metadata_target(&target) {
            return Err(json_error(
                StatusCode::FORBIDDEN,
                "禁止转发到云元数据地址",
            ));
        }
        if is_denied_target(state, &target).await {
            return Err(json_error(
                StatusCode::FORBIDDEN,
                format!("目标在禁止网段内（--oc-deny-cidr）：{target}"),
            ));
        }
        tracing::debug!(%target, "地址式转发");
        return Ok(Target {
            base: target,
            path,
            inject: None,
            strip_auth: false,
        });
    }

    // ② 静态上游：--upstream <name>，或 --opencode 对应的 default
    if let Some(base) = state.config.upstream_by_name(&seg) {
        return Ok(Target {
            base,
            path,
            inject: state.config.credential_for(&seg),
            strip_auth: false,
        });
    }

    // ③ 用户后端：别名或 id。必须带账户 JWT —— 据此定位用户，只能访问自己的后端。
    let Some(token) = auth.bearer.as_deref() else {
        return Err(json_error(
            StatusCode::UNAUTHORIZED,
            "需要登录：/oc/<别名> 需携带账户令牌（Authorization: Bearer …）",
        ));
    };
    let user_id = match crate::auth::decode_token(token, &state.config.secret_key) {
        Ok(u) => u,
        Err(_) => {
            return Err(json_error(
                StatusCode::UNAUTHORIZED,
                "Could not validate credentials",
            ))
        }
    };
    let row = match state.db.find_config_by_alias(&user_id, &seg) {
        Ok(r) => r,
        Err(e) => {
            tracing::error!(error = %e, "按别名查后端配置失败");
            return Err(json_error(StatusCode::INTERNAL_SERVER_ERROR, "database error"));
        }
    }
    .or(match state.db.find_config_by_id(&user_id, &seg) {
        Ok(r) => r,
        Err(e) => {
            tracing::error!(error = %e, "按 id 查后端配置失败");
            return Err(json_error(StatusCode::INTERNAL_SERVER_ERROR, "database error"));
        }
    });
    let Some(row) = row else {
        return Err(json_error(
            StatusCode::NOT_FOUND,
            format!("unknown alias '{seg}': 该用户名下没有登记此别名"),
        ));
    };
    if is_metadata_target(&row.backend_url) {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            "禁止转发到云元数据地址",
        ));
    }
    if is_denied_target(state, &row.backend_url).await {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            format!(
                "目标在禁止网段内（--oc-deny-cidr）：{}。",
                row.backend_url
            ),
        ));
    }
    let inject = row
        .auth_token
        .as_deref()
        .map(|token| {
            (
                row.username.clone().unwrap_or_else(|| "opencode".to_string()),
                token.to_string(),
            )
        });
    Ok(Target {
        base: row.backend_url.trim_end_matches('/').to_string(),
        path,
        inject,
        // 客户端带的是 Bearer 身份令牌，不能转发给 opencode
        strip_auth: true,
    })
}

/// 不应转发的逐跳首部
fn is_hop_by_hop(name: &HeaderName) -> bool {
    matches!(
        name.as_str(),
        "connection" | "keep-alive" | "proxy-authenticate" | "proxy-authorization"
            | "te" | "trailer" | "transfer-encoding" | "upgrade" | "host" | "content-length"
    )
}

/// 浏览器专有首部：描述的是「浏览器 → 反代」这一跳。
/// 反代对上游来说是另一个客户端，原样透传会让上游误判为跨站请求
/// （opencode v2 的 request-site 中间件见到 Sec-Fetch-Site + 外部 Origin 会回 403）。
fn is_browser_only(name: &HeaderName) -> bool {
    matches!(
        name.as_str(),
        "origin"
            | "referer"
            | "sec-fetch-site"
            | "sec-fetch-mode"
            | "sec-fetch-dest"
            | "sec-fetch-user"
    )
}

pub async fn proxy_to_opencode(state: crate::AppState, req: Request) -> Response {
    let method = req.method().clone();
    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|p| p.as_str().to_string())
        .unwrap_or_else(|| "/".to_string());

    let (parts, body) = req.into_parts();
    let auth = parse_auth(&parts.headers);

    let target = match resolve_target(&state, &path_and_query, &auth).await {
        Ok(t) => t,
        Err(resp) => return resp,
    };
    let url = format!("{}{}", target.base, target.path);

    let mut builder = state.client.request(method, &url);
    for (name, value) in parts.headers.iter() {
        if is_hop_by_hop(name) || is_browser_only(name) {
            continue;
        }
        // 别名式：客户端带的是账户令牌，不能泄露给上游
        if target.strip_auth && name.as_str() == "authorization" {
            continue;
        }
        builder = builder.header(name, value.clone());
    }
    // 上游配置了凭据 → 用它覆盖浏览器传来的 Authorization
    if let Some((username, token)) = &target.inject {
        let basic = base64_encode(format!("{username}:{token}").as_bytes());
        builder = builder.header(axum::http::header::AUTHORIZATION, format!("Basic {basic}"));
    }
    let bytes = match axum::body::to_bytes(body, 32 * 1024 * 1024).await {
        Ok(b) => b,
        Err(e) => {
            tracing::error!(error = %e, "读取请求体失败");
            return json_error(StatusCode::BAD_REQUEST, "invalid request body");
        }
    };

    let upstream = match builder.body(bytes).send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!(error = %e, %url, "opencode 上游不可达");
            return json_error(
                StatusCode::BAD_GATEWAY,
                format!("opencode upstream unreachable: {e}"),
            );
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
        json_error(StatusCode::INTERNAL_SERVER_ERROR, "proxy error")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_roundtrip() {
        for s in ["http://192.168.2.158:4096", "https://a.b/c?d=1", ""] {
            let enc = base64_encode(s.as_bytes());
            assert_eq!(base64_decode(&enc).unwrap(), s.as_bytes());
        }
    }

    #[test]
    fn target_segment_detection() {
        let url = "http://192.168.2.158:4096";
        let seg = base64_encode(url.as_bytes())
            .replace('+', "-")
            .replace('/', "_")
            .trim_end_matches('=')
            .to_string();
        assert_eq!(decode_target_segment(&seg).as_deref(), Some(url));
        // 普通 id / 名字不会被误判
        assert_eq!(decode_target_segment("nuc1"), None);
        assert_eq!(decode_target_segment("default"), None);
        assert_eq!(decode_target_segment("e2e-backend-001"), None);
    }

    #[test]
    fn splits_oc_path() {
        let (seg, path, q) = split_oc_path("/oc/nuc1/api/info?x=1").unwrap();
        assert_eq!((seg.as_str(), path.as_str(), q.as_str()), ("nuc1", "/api/info", "?x=1"));
        let (seg, path, q) = split_oc_path("/oc/nuc1").unwrap();
        assert_eq!((seg.as_str(), path.as_str(), q.as_str()), ("nuc1", "/", ""));
        assert!(split_oc_path("/api/info").is_none());
    }

    #[test]
    fn parses_host_port() {
        assert_eq!(host_port("http://192.168.2.158:4096"), Some(("192.168.2.158".into(), 4096)));
        assert_eq!(host_port("https://oc.example.com"), Some(("oc.example.com".into(), 443)));
        assert_eq!(host_port("http://[::1]:4096/x"), Some(("::1".into(), 4096)));
        assert_eq!(host_port("http://user:pw@h:1"), Some(("h".into(), 1)));
    }

    #[test]
    fn private_ip_ranges() {
        for s in ["127.0.0.1", "192.168.2.158", "10.0.0.5", "172.16.0.1", "169.254.169.254", "::1", "fd00::1"] {
            assert!(is_private_ip(s.parse().unwrap()), "{s} 应判为内网");
        }
        for s in ["8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"] {
            assert!(!is_private_ip(s.parse().unwrap()), "{s} 应判为公网");
        }
    }

    #[test]
    fn blocks_cloud_metadata_targets() {
        for u in [
            "http://169.254.169.254/latest/meta-data/",
            "https://metadata.google.internal/computeMetadata/v1/",
            "http://100.100.100.200/latest/meta-data/",
            "http://[fd00:ec2::254]/latest/",
            "http://169.254.170.2/v2/credentials",
        ] {
            assert!(is_metadata_target(u), "{u} 应被屏蔽");
        }
        for u in ["http://192.168.2.158:4096", "http://opencode.internal:4096"] {
            assert!(!is_metadata_target(u), "{u} 不应被屏蔽");
        }
    }

    #[test]
    fn constant_time_eq_works() {
        assert!(constant_time_eq("abc", "abc"));
        assert!(!constant_time_eq("abc", "abd"));
        assert!(!constant_time_eq("abc", "ab"));
        assert!(constant_time_eq("", ""));
    }

    #[test]
    fn parses_bearer_and_proxy_token() {
        let mut headers = HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            HeaderValue::from_static("Bearer jwt-123"),
        );
        headers.insert(
            HeaderName::from_static("x-proxy-token"),
            HeaderValue::from_static("secret"),
        );
        let auth = parse_auth(&headers);
        assert_eq!(auth.bearer.as_deref(), Some("jwt-123"));
        assert_eq!(auth.proxy_token.as_deref(), Some("secret"));

        // Basic 头不当作身份
        let mut headers = HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            HeaderValue::from_static("Basic dXNlcjpwYXNz"),
        );
        let auth = parse_auth(&headers);
        assert_eq!(auth.bearer, None);
    }
}
