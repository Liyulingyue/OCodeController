// OCodeController 桌面应用（Tauri 壳）
//
// 设计要点：
// - **同进程**：axum 服务与窗口跑在同一个进程里，不 spawn 子进程
// - **只监听回环**：127.0.0.1:随机端口 → 只有本机能访问，局域网也打不开
// - **窗口加载本机服务**：webview 打开 http://127.0.0.1:<port>，与 API 同源
//   → 浏览器那套限制（混合内容 / CORS / PNA / 证书信任）全部不适用
// - **真正的转发由 Rust 侧完成**：webview 只跟 127.0.0.1 说话，
//   去连用户的内网 opencode 的是 Rust 进程 → 无 CORS、无混合内容
//
// 用户视角：双击 exe → 窗口打开 → 只填 opencode 后端（内网地址 + 密码）即可。
use ocode_server::config::Config;
use ocode_server::db::Db;
use ocode_server::{build_http_client, build_router, AppState};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// 前端引导脚本：告知前端"运行在桌面模式"，并给出本机服务地址
fn bootstrap_script() -> String {
    // 窗口就加载 http://127.0.0.1:<port>，所以 origin 就是后端服务器地址
    "window.__OC_DESKTOP__ = true;".to_string()
}

/// 组装服务状态：与命令行版同一套账户 API + 反代
fn build_state() -> Result<AppState, Box<dyn std::error::Error>> {
    // 数据目录：exe 同级的 data/（便携模式）
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    let data_dir = exe_dir.join("data");
    let _ = std::fs::create_dir_all(&data_dir);

    // 桌面模式：固定监听回环随机端口 + 数据目录 + 前端资源由本机服务托管
    let config = Config::desktop(data_dir.join("ocode.db"), frontend_dir());

    let db = Db::open(&config.db)?;
    let client = build_http_client(&config)?;
    Ok(AppState {
        config,
        db,
        client,
        bootstrap: Some(bootstrap_script()),
    })
}

/// 前端资源目录：优先 exe 同级 resources/，其次开发时的 ../pwa/dist
fn frontend_dir() -> std::path::PathBuf {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()));
    if let Some(dir) = &exe_dir {
        let bundled = dir.join("resources");
        if bundled.join("index.html").exists() {
            return bundled;
        }
        let dev = dir.join("..").join("..").join("pwa").join("dist");
        if dev.join("index.html").exists() {
            return dev;
        }
    }
    std::path::PathBuf::from("../pwa/dist")
}

/// 启动本机服务，返回实际监听地址
async fn start_server(state: AppState) -> Result<String, Box<dyn std::error::Error>> {
    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let url = format!("http://{}", addr);
    tracing::info!(%url, "本机服务已启动");

    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app.into_make_service()).await {
            tracing::error!(error = %e, "本机服务异常退出");
        }
    });
    Ok(url)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    tauri::Builder::default()
        .setup(|app| {
            let state = build_state()?;
            let handle = app.handle().clone();

            // 在后台运行时启动本机服务，拿到端口后再开窗
            tauri::async_runtime::block_on(async {
                let url = start_server(state).await?;

                let mut builder = WebviewWindowBuilder::new(
                    &handle,
                    "main",
                    WebviewUrl::External(url.parse()?),
                )
                .title("OCodeController")
                .inner_size(1180.0, 780.0)
                .min_inner_size(480.0, 520.0)
                .resizable(true);

                #[cfg(target_os = "windows")]
                {
                    builder = builder
                        .decorations(true)
                        .shadow(true);
                }

                builder.build()?;

                // 窗口显示后聚焦
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
                Ok::<(), Box<dyn std::error::Error>>(())
            })
        })
        .run(tauri::generate_context!())
        .expect("error while running application");
}
