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
}

impl Config {
    /// opencode 上游（去掉末尾斜杠）
    pub fn opencode_base(&self) -> Option<String> {
        self.opencode
            .as_ref()
            .map(|u| u.trim_end_matches('/').to_string())
    }

    pub fn cors_origin_list(&self) -> Vec<String> {
        self.cors_origins
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect()
    }
}
