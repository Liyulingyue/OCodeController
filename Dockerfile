# OCodeController 单二进制镜像
# 一个镜像同时提供：账户 API + PWA 静态托管 + opencode 反代
#
#   docker build -t ocode-server:latest .
#   docker run -d --name ocode-server -p 16082:16082 \
#     -v ocode-data:/data -e SECRET_KEY=xxx ocode-server:latest

# ---------- 阶段 1：构建 PWA ----------
FROM node:22-slim AS pwa
WORKDIR /app/pwa
# 先只拷依赖清单，让 npm 层能被缓存
COPY pwa/package.json pwa/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY pwa/ ./
RUN npm run build

# ---------- 阶段 2：构建 Rust 后端 ----------
# 用 musl 目标做静态链接：产物不依赖 glibc 版本，可直接放进任意发行版的镜像，
# 也不会因 rust:1-slim 的基线（bookworm→trixie）变化而出现 GLIBC_*.not found。
FROM rust:1-slim AS server
# bcrypt / rusqlite(bundled) / ring 需要 C 工具链；musl-gcc 用于静态链接
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential pkg-config musl-tools \
    && rm -rf /var/lib/apt/lists/*
RUN rustup target add x86_64-unknown-linux-musl
WORKDIR /app
COPY server/Cargo.toml server/Cargo.lock ./
COPY server/src ./src
RUN cargo build --release --locked --target x86_64-unknown-linux-musl

# ---------- 阶段 3：运行时 ----------
FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home --shell /usr/sbin/nologin ocode

WORKDIR /app
COPY --from=server /app/target/x86_64-unknown-linux-musl/release/ocode-server /usr/local/bin/ocode-server
COPY --from=pwa /app/pwa/dist /srv/pwa

# SQLite 库放在挂载点里，容器重建不丢数据
RUN mkdir -p /data && chown -R ocode:ocode /data /srv/pwa
VOLUME ["/data"]

ENV LISTEN=0.0.0.0:16082 \
    DATABASE_PATH=/data/ocode.db \
    STATIC_DIR=/srv/pwa \
    RUST_LOG=info

EXPOSE 16082
USER ocode

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS http://127.0.0.1:16082/health || exit 1

ENTRYPOINT ["/usr/local/bin/ocode-server"]
