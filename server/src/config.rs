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

    /// 反代密钥：这台反代的"门禁钥匙"。
    /// 未配置（且未给 --proxy-token-file）时启动会**自动随机生成并打印**——默认即安全，
    /// 而不是"不设防"。请求必须带 `X-Proxy-Token: <密钥>`，否则一律拒绝。
    #[arg(long, env = "PROXY_TOKEN")]
    pub proxy_token: Option<String>,

    /// 反代密钥文件（Docker/K8s secret 友好）；优先级高于 --proxy-token
    #[arg(long, env = "PROXY_TOKEN_FILE")]
    pub proxy_token_file: Option<PathBuf>,

    /// 禁止转发的网段（CIDR，逗号分隔）：公网部署时用来把"自己的内网"排除在外，
    /// 避免反代被别人当成探内网的跳板。例：`--oc-deny-cidr 192.168.0.0/16,10.0.0.0/8`
    #[arg(long = "oc-deny-cidr", value_name = "CIDR", value_delimiter = ',', env = "OC_DENY_CIDR")]
    pub oc_deny_cidrs: Vec<String>,

    /// 上游 CA 证书（PEM）：信任自签 https 的 opencode。可重复传，也可用逗号分隔。
    #[arg(long = "upstream-ca", value_name = "PATH", value_delimiter = ',', env = "UPSTREAM_CAS")]
    pub upstream_cas: Vec<String>,

    /// 跳过上游 TLS 证书校验（仅限受控内网；与 --upstream-ca 二选一，安全性更差）
    #[arg(long, env = "INSECURE_UPSTREAM")]
    pub insecure_upstream: bool,

    /// 是否允许登录（false 时 /api/auth/login 返回 403）。
    /// 部署方可只开"登录"不开"注册"，或两者全关（纯直连模式）。
    #[arg(long, env = "ALLOW_LOGIN", default_value_t = true)]
    pub allow_login: bool,

    /// 是否允许注册（false 时 /api/auth/register 返回 403）
    #[arg(long, env = "ALLOW_REGISTER", default_value_t = true)]
    pub allow_register: bool,
}

/// 一个 CIDR 网段（用于禁止转发某些网段）
#[derive(Debug, Clone)]
pub struct Cidr {
    addr: std::net::IpAddr,
    prefix: u8,
}

impl Cidr {
    /// 解析 "192.168.0.0/16" / "fd00::/8"
    pub fn parse(s: &str) -> Option<Self> {
        let s = s.trim();
        let (ip, prefix) = s.split_once('/')?;
        let addr: std::net::IpAddr = ip.trim().parse().ok()?;
        let prefix: u8 = prefix.trim().parse().ok()?;
        let max = if addr.is_ipv4() { 32 } else { 128 };
        if prefix > max {
            return None;
        }
        Some(Self { addr, prefix })
    }

    /// 目标 IP 是否落在该网段内
    pub fn contains(&self, ip: &std::net::IpAddr) -> bool {
        match (self.addr, *ip) {
            (std::net::IpAddr::V4(a), std::net::IpAddr::V4(b)) => {
                let mask = if self.prefix == 0 { 0u32 } else { u32::MAX << (32 - self.prefix) };
                (u32::from(a) & mask) == (u32::from(b) & mask)
            }
            (std::net::IpAddr::V6(a), std::net::IpAddr::V6(b)) => {
                let mask = if self.prefix == 0 { 0u128 } else { u128::MAX << (128 - self.prefix) };
                (u128::from(a) & mask) == (u128::from(b) & mask)
            }
            // IPv4 目标不落在 IPv6 网段（反之亦然）
            _ => false,
        }
    }
}

/// 地址式转发的准入策略
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetPolicy {
    Any,
    Private,
    Off,
}

impl Config {
    /// 桌面模式（exe）配置：只监听回环随机端口，数据与前端资源路径由调用方指定。
    /// 不设反代密钥（只监听 127.0.0.1，不需要门禁）。
    pub fn desktop(db: PathBuf, static_dir: PathBuf) -> Self {
        Self {
            listen: "127.0.0.1:0".parse().expect("回环地址合法"),
            db,
            static_dir: Some(static_dir),
            opencode: None,
            upstreams: Vec::new(),
            credentials: Vec::new(),
            tls_cert: None,
            tls_key: None,
            secret_key: "desktop-local-secret-change-in-production".to_string(),
            token_expire_minutes: 60 * 24 * 7,
            redeem_member: "MEMBER2025".to_string(),
            redeem_vip: "VIP2025".to_string(),
            cors_origins: "*".to_string(),
            oc_target_policy: "any".to_string(),
            proxy_token: None,
            proxy_token_file: None,
            upstream_cas: Vec::new(),
            insecure_upstream: false,
            oc_deny_cidrs: Vec::new(),
            allow_login: true,
            allow_register: true,
        }
    }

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

    /// 反代密钥（启动时已解析：文件 > 命令行 > 自动生成）
    pub fn proxy_token(&self) -> Option<&str> {
        self.proxy_token.as_deref().map(str::trim).filter(|s| !s.is_empty())
    }

    /// 禁止转发的网段（CIDR）
    pub fn deny_cidrs(&self) -> Vec<crate::config::Cidr> {
        self.oc_deny_cidrs.iter().filter_map(|s| Cidr::parse(s)).collect()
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cidr_matching() {
        let c = Cidr::parse("192.168.0.0/16").unwrap();
        assert!(c.contains(&"192.168.2.158".parse().unwrap()));
        assert!(c.contains(&"192.168.255.1".parse().unwrap()));
        assert!(!c.contains(&"10.0.0.5".parse().unwrap()));
        assert!(!c.contains(&"8.8.8.8".parse().unwrap()));

        let c2 = Cidr::parse("10.0.0.0/8").unwrap();
        assert!(c2.contains(&"10.1.2.3".parse().unwrap()));
        assert!(!c2.contains(&"192.168.0.1".parse().unwrap()));

        // /32 精确匹配、/0 匹配全部
        let c3 = Cidr::parse("192.168.2.158/32").unwrap();
        assert!(c3.contains(&"192.168.2.158".parse().unwrap()));
        assert!(!c3.contains(&"192.168.2.159".parse().unwrap()));
        let c4 = Cidr::parse("0.0.0.0/0").unwrap();
        assert!(c4.contains(&"8.8.8.8".parse().unwrap()));

        // IPv6
        let c5 = Cidr::parse("fd00::/8").unwrap();
        assert!(c5.contains(&"fd00::1".parse().unwrap()));
        assert!(!c5.contains(&"2001:4860::1".parse().unwrap()));

        // 非法输入
        assert!(Cidr::parse("192.168.0.0").is_none());
        assert!(Cidr::parse("192.168.0.0/33").is_none());
        assert!(Cidr::parse("not-an-ip/8").is_none());
    }
}
