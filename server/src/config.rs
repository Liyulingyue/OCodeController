// 配置：CLI 参数优先，环境变量兜底（与 Python 版 .env 习惯一致）
use std::net::SocketAddr;
use std::path::PathBuf;

use clap::Parser;

#[derive(Parser, Debug, Clone)]
#[command(name = "ocode-server", version, about)]
pub struct Config {
    /// 监听地址
    #[arg(long, env = "LISTEN", default_value = "0.0.0.0:8080")]
    pub listen: SocketAddr,

    /// SQLite 数据库路径（复用旧的 opencode_harmony.db 亦可）
    #[arg(long, env = "DATABASE_PATH", default_value = "./data/ocode.db")]
    pub db: PathBuf,

    /// PWA 静态资源目录（构建产物 pwa/dist）；不设置则不托管静态文件
    #[arg(long, env = "STATIC_DIR")]
    pub static_dir: Option<PathBuf>,

    /// opencode 上游地址（启用 /api/* 反代）
    #[arg(long, env = "OPENCODE_URL")]
    pub opencode: Option<String>,

    /// 具名上游：name=url，可重复传。PWA 中后端地址填 https://域名/oc/<name> 即可
    /// 连到对应的 opencode（浏览器始终同源，不触发 CORS / 混合内容 / PNA）。
    #[arg(long = "upstream", value_name = "NAME=URL", value_delimiter = ',', env = "UPSTREAMS")]
    pub upstreams: Vec<String>,

    /// 上游凭据：name=user:token，可重复传。转发时注入 Basic 认证，
    /// 浏览器无需（也不应）持有 opencode 密码。
    #[arg(long = "credential", value_name = "NAME=USER:TOKEN", value_delimiter = ',', env = "CREDENTIALS")]
    pub credentials: Vec<String>,

    /// TLS 证书（PEM）
    #[arg(long, env = "TLS_CERT")]
    pub tls_cert: Option<PathBuf>,

    /// TLS 私钥（PEM）
    #[arg(long, env = "TLS_KEY")]
    pub tls_key: Option<PathBuf>,

    /// JWT 签名密钥
    #[arg(long, env = "SECRET_KEY", default_value = "your-secret-key-change-in-production")]
    pub secret_key: String,

    /// 访问令牌有效期（分钟）
    #[arg(long, env = "ACCESS_TOKEN_EXPIRE_MINUTES", default_value_t = 60 * 24 * 7)]
    pub token_expire_minutes: i64,

    /// 会员兑换码
    #[arg(long, env = "REDEEM_MEMBER", default_value = "MEMBER2025")]
    pub redeem_member: String,

    /// VIP 兑换码
    #[arg(long, env = "REDEEM_VIP", default_value = "VIP2025")]
    pub redeem_vip: String,

    /// 允许的跨域来源（逗号分隔）；默认回显任意来源（与旧版一致，便于本地联调）
    #[arg(long, env = "CORS_ORIGINS", default_value = "*")]
    pub cors_origins: String,

    /// 地址式转发策略（/oc/<base64url(地址)>/...）：
    /// any=允许任意 http(s) 地址；private=仅内网/回环地址（公网部署推荐，防 SSRF）；
    /// off=禁用地址式转发（只认 --upstream 名与云端登记的后端 id）
    #[arg(long, env = "OC_TARGET_POLICY", default_value = "any")]
    pub oc_target_policy: String,

    /// 反代访问密钥（可选）：地址式 / 静态上游转发时，请求必须带 `X-Proxy-Token` 头且匹配。
    /// 用途：反代一旦暴露到公网，地址式转发就等于"开放代理"，用此密钥限制使用者。
    /// （用户自己的后端走别名式时用账户 JWT 验证，不需要此密钥。）
    #[arg(long, env = "PROXY_TOKEN")]
    pub proxy_token: Option<String>,

    /// 上游 CA 证书（PEM）：信任自签 https 的 opencode。可重复传，也可用逗号分隔。
    #[arg(long = "upstream-ca", value_name = "PATH", value_delimiter = ',', env = "UPSTREAM_CAS")]
    pub upstream_cas: Vec<String>,

    /// 跳过上游 TLS 证书校验（仅限受控内网；与 --upstream-ca 二选一，安全性更差）
    #[arg(long, env = "INSECURE_UPSTREAM")]
    pub insecure_upstream: bool,
}

/// 地址式转发的准入策略
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetPolicy {
    Any,
    Private,
    Off,
}

impl Config {
    /// opencode 上游（去掉末尾斜杠）
    pub fn opencode_base(&self) -> Option<String> {
        self.opencode
            .as_ref()
            .map(|u| u.trim_end_matches('/').to_string())
    }

    /// 具名上游表：name → base url
    pub fn upstream_map(&self) -> Vec<(String, String)> {
        self.upstreams
            .iter()
            .filter_map(|entry| {
                let (name, url) = entry.split_once('=')?;
                let url = url.trim().trim_end_matches('/');
                if name.trim().is_empty() || url.is_empty() {
                    None
                } else {
                    Some((name.trim().to_string(), url.to_string()))
                }
            })
            .collect()
    }

    /// 上游凭据表：name → (username, token)
    pub fn credential_map(&self) -> Vec<(String, (String, String))> {
        self.credentials
            .iter()
            .filter_map(|entry| {
                let (name, cred) = entry.split_once('=')?;
                let (user, token) = cred.split_once(':')?;
                let name = name.trim();
                if name.is_empty() || user.is_empty() || token.is_empty() {
                    None
                } else {
                    Some((name.to_string(), (user.to_string(), token.to_string())))
                }
            })
            .collect()
    }

    /// 按名称取静态上游 base url：`default` → --opencode，其余查 --upstream
    pub fn upstream_by_name(&self, name: &str) -> Option<String> {
        if name == "default" {
            return self.opencode_base();
        }
        self.upstream_map()
            .into_iter()
            .find(|(n, _)| n == name)
            .map(|(_, u)| u)
    }

    /// 地址式转发策略
    pub fn target_policy(&self) -> TargetPolicy {
        match self.oc_target_policy.trim().to_ascii_lowercase().as_str() {
            "off" | "none" | "disabled" => TargetPolicy::Off,
            "private" | "lan" | "internal" => TargetPolicy::Private,
            _ => TargetPolicy::Any,
        }
    }

    /// 反代访问密钥（未配置 → 不做门禁）
    pub fn proxy_token(&self) -> Option<&str> {
        self.proxy_token.as_deref().map(str::trim).filter(|s| !s.is_empty())
    }

    /// 取某个具名上游的凭据（配置了才有）
    pub fn credential_for(&self, name: &str) -> Option<(String, String)> {
        self.credential_map()
            .into_iter()
            .find(|(n, _)| n == name)
            .map(|(_, c)| c)
    }

    pub fn cors_origin_list(&self) -> Vec<String> {
        self.cors_origins
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect()
    }
}
