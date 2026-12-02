// ocode-server：账户 API + PWA 静态托管 + opencode 反代（单二进制）
// 库在 lib.rs（供 Tauri 壳复用同一套服务），这里只做 CLI 与监听。
use std::net::SocketAddr;

use clap::Parser;

use ocode_server::config::Config;
use ocode_server::db::Db;
use ocode_server::{build_http_client, build_router, AppState};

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

    // 反代密钥：文件 > 命令行 > 不配（则不做门禁，仅告警）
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
        (None, None) => None,
    };
    match &token {
        Some(t) if t.len() < 16 => {
            tracing::warn!("反代密钥只有 {} 字符，建议至少 16 位", t.len());
        }
        Some(_) => tracing::info!("反代密钥已启用：所有转发请求需带 X-Proxy-Token"),
        None => tracing::warn!(
            "未配置反代密钥：任何知道反代地址的人都能用它转发（建议 --proxy-token 或 --proxy-token-file）"
        ),
    }
    config.proxy_token = token;

    let db = Db::open(&config.db)?;
    let client = build_http_client(&config)?;
    let state = AppState {
        config: config.clone(),
        db,
        client,
        bootstrap: None,
    };

    if let Some(dir) = config.static_dir.clone() {
        if !dir.exists() {
            tracing::warn!(dir = %dir.display(), "静态目录不存在，PWA 托管已禁用");
        } else {
            tracing::info!(dir = %dir.display(), "已启用 PWA 静态托管");
        }
    }

    let app = build_router(state);

    let addr: SocketAddr = config.listen;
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

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    // SIGTERM：必须真的 await 信号流的 recv()。
    // 若只创建流就丢弃，async 块会立即完成 → select! 立刻选中 →
    // with_graceful_shutdown 马上触发 → 绑定端口后即退出（Linux 容器里表现为无限重启）。
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sig) => {
                sig.recv().await;
            }
            // 装不上信号处理器时保持等待，绝不能"立即完成"
            Err(_) => std::future::pending::<()>().await,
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

#[cfg(test)]
mod tests {
    /// 回归测试：SIGTERM 等待器不能立即完成。
    /// 曾经的 bug：只创建信号流就丢弃 → future 立即完成 → 服务绑定端口后马上退出。
    #[cfg(unix)]
    #[tokio::test]
    async fn terminate_waiter_does_not_complete_immediately() {
        let waiter = async {
            match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                Ok(mut sig) => {
                    sig.recv().await;
                }
                Err(_) => std::future::pending::<()>().await,
            }
        };
        // 300ms 内不应完成
        let r = tokio::time::timeout(std::time::Duration::from_millis(300), waiter).await;
        assert!(
            r.is_err(),
            "SIGTERM 等待器提前完成了 —— 会导致服务启动后立刻优雅退出"
        );
    }
}
