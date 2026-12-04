fn main() {
    // 前端产物是 include_dir! 编进二进制的：dist 变了必须重编，否则会打包出旧界面
    println!("cargo:rerun-if-changed=../pwa/dist");
    tauri_build::build()
}
