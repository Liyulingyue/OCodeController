// 数据访问层：SQLite（rusqlite，单连接 + 互斥锁）
// 表结构与列名与旧 Python 版保持一致，可直接复用同一个 opencode_harmony.db
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use chrono::NaiveDateTime;
use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::datetime::{now, to_iso, to_sqlite};
use crate::error::ApiResult;
use crate::models::{
    BackendConfigResponse, BackendConfigSync, DeviceResponse, MessageContentSync, SessionResponse,
    SessionSync, UserResponse,
};

/// 单连接 + 互斥锁：SQLite 写入本就串行化，单连接足够，且省去连接池依赖
#[derive(Debug, Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

/// 别名规范化：去首尾空白；空串 → None
pub fn normalize_alias(alias: Option<&str>) -> Option<&str> {
    let a = alias?.trim();
    if a.is_empty() {
        None
    } else {
        Some(a)
    }
}

/// 别名合法性：URL 安全字符（字母/数字/-/_），长度 ≤ 32
/// （别名会出现在 /oc/<alias> 路径里；限制字符集可避免编码歧义，
///   也避免与 base64url 地址段混淆——两者字符集相同，靠"能否解出 http(s) 前缀"区分）
pub fn valid_alias(alias: &str) -> bool {
    !alias.is_empty()
        && alias.len() <= 32
        && alias
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// 用户行
#[derive(Debug, Clone)]
pub struct UserRow {
    pub id: String,
    pub username: String,
    pub password_hash: String,
    pub plan: Option<String>,
    pub created_at: NaiveDateTime,
}

#[derive(Debug, Clone)]
pub struct DeviceRow {
    pub id: String,
    pub user_id: String,
    pub device_name: Option<String>,
    pub device_id: String,
    pub last_login: NaiveDateTime,
}

#[derive(Debug, Clone)]
pub struct ConfigRow {
    pub id: String,
    pub user_id: String,
    pub backend_url: String,
    pub username: Option<String>,
    pub auth_token: Option<String>,
    pub remark: Option<String>,
    /// 别名（用户自定义，用户内唯一）：/oc/<alias> 反代时用它定位后端
    pub alias: Option<String>,
    pub is_active: bool,
    pub updated_at: NaiveDateTime,
}

#[derive(Debug, Clone)]
pub struct SessionRow {
    pub id: String,
    pub user_id: String,
    pub title: Option<String>,
    pub backend_url: Option<String>,
    pub backend_id: Option<String>,
    pub directory: Option<String>,
    pub remote_session_id: Option<String>,
    pub preferred_model: Option<String>,
    pub last_access: Option<NaiveDateTime>,
    pub created_at: NaiveDateTime,
    pub updated_at: NaiveDateTime,
}

impl Db {
    pub fn open(path: &Path) -> ApiResult<Self> {
        if let Some(dir) = path.parent() {
            if !dir.as_os_str().is_empty() {
                std::fs::create_dir_all(dir).map_err(|e| {
                    tracing::error!(error = %e, path = %dir.display(), "创建数据目录失败");
                    crate::error::ApiError::internal("cannot create data directory")
                })?;
            }
        }
        let conn = Connection::open(path).map_err(|e| {
            tracing::error!(error = %e, "打开数据库失败");
            crate::error::ApiError::internal("cannot open database")
        })?;
        let db = Self { conn: Arc::new(Mutex::new(conn)) };
        db.init_schema()?;
        Ok(db)
    }

    pub fn open_memory() -> ApiResult<Self> {
        let conn = Connection::open_in_memory().map_err(|e| {
            crate::error::ApiError::internal("cannot open in-memory database")
        })?;
        let db = Self { conn: Arc::new(Mutex::new(conn)) };
        db.init_schema()?;
        Ok(db)
    }

    fn conn(&self) -> ApiResult<MutexGuard<'_, Connection>> {
        self.conn.lock().map_err(|e| {
            tracing::error!(error = %e, "数据库锁已中毒");
            crate::error::ApiError::internal("database lock poisoned")
        })
    }

    /// 建表（IF NOT EXISTS）—— 已存在的旧库不会被改动，天然兼容
    fn init_schema(&self) -> ApiResult<()> {
        {
            // 注意：conn 守卫必须在此作用域内结束——migrate_schema 会重新加锁，
            // 若守卫仍存活 → Mutex 重入死锁（曾致死锁）
            let conn = self.conn()?;
            conn.execute_batch(
                r#"
            PRAGMA journal_mode=WAL;
            PRAGMA foreign_keys=ON;

            CREATE TABLE IF NOT EXISTS users (
                id VARCHAR(36) PRIMARY KEY,
                username VARCHAR(64) NOT NULL UNIQUE,
                password_hash VARCHAR(256) NOT NULL,
                plan VARCHAR(16),
                created_at DATETIME NOT NULL
            );
            CREATE INDEX IF NOT EXISTS ix_users_username ON users (username);

            CREATE TABLE IF NOT EXISTS devices (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                device_name VARCHAR(128),
                device_id VARCHAR(64) NOT NULL UNIQUE,
                last_login DATETIME NOT NULL
            );
            CREATE INDEX IF NOT EXISTS ix_devices_device_id ON devices (device_id);

            CREATE TABLE IF NOT EXISTS backend_configs (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                backend_url VARCHAR(512) NOT NULL,
                username VARCHAR(128),
                auth_token VARCHAR(512),
                remark VARCHAR(256),
                alias VARCHAR(64),
                is_active BOOLEAN NOT NULL DEFAULT 0,
                updated_at DATETIME NOT NULL
            );

            CREATE TABLE IF NOT EXISTS message_contents (
                session_id VARCHAR(64) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                payload TEXT NOT NULL,
                updated_at DATETIME NOT NULL
            );
            CREATE INDEX IF NOT EXISTS ix_message_contents_user ON message_contents (user_id);

            CREATE TABLE IF NOT EXISTS sessions (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title VARCHAR(256),
                backend_url VARCHAR(512),
                backend_id VARCHAR(36),
                directory VARCHAR(512),
                remote_session_id VARCHAR(256),
                preferred_model VARCHAR(128),
                last_access DATETIME,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL
            );
            "#,
            )?;
        } // ← conn 守卫在此释放
        self.migrate_schema()?;
        Ok(())
    }

    /// 旧库迁移：`CREATE TABLE IF NOT EXISTS` 不会给已有表加列，这里补齐新列与索引
    fn migrate_schema(&self) -> ApiResult<()> {
        let conn = self.conn()?;
        // backend_configs.alias：别名式反代用（/oc/<alias>）
        let has_alias: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('backend_configs') WHERE name = 'alias'",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if has_alias == 0 {
            tracing::info!("迁移：backend_configs 增加 alias 列");
            conn.execute("ALTER TABLE backend_configs ADD COLUMN alias VARCHAR(64)", [])?;
        }
        // 同一用户内别名唯一（NULL 不参与唯一约束）
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_backend_configs_alias
             ON backend_configs (user_id, alias)",
            [],
        )?;
        Ok(())
    }

    // ---------- 用户 ----------

    pub fn find_user_by_username(&self, username: &str) -> ApiResult<Option<UserRow>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, username, password_hash, plan, created_at FROM users WHERE username = ?1",
        )?;
        let row = stmt
            .query_row(params![username], |r| {
                Ok(UserRow {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    password_hash: r.get(2)?,
                    plan: r.get(3)?,
                    created_at: parse_dt(r.get::<_, String>(4)?),
                })
            })
            .optional()?;
        Ok(row)
    }

    pub fn find_user_by_id(&self, id: &str) -> ApiResult<Option<UserRow>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, username, password_hash, plan, created_at FROM users WHERE id = ?1",
        )?;
        let row = stmt
            .query_row(params![id], |r| {
                Ok(UserRow {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    password_hash: r.get(2)?,
                    plan: r.get(3)?,
                    created_at: parse_dt(r.get::<_, String>(4)?),
                })
            })
            .optional()?;
        Ok(row)
    }

    pub fn create_user(&self, id: &str, username: &str, password_hash: &str) -> ApiResult<()> {
        let conn = self.conn()?;
        conn.execute(
            "INSERT INTO users (id, username, password_hash, plan, created_at) VALUES (?1, ?2, ?3, 'free', ?4)",
            params![id, username, password_hash, to_sqlite(&now())],
        )?;
        Ok(())
    }

    pub fn set_user_plan(&self, user_id: &str, plan: &str) -> ApiResult<()> {
        let conn = self.conn()?;
        conn.execute("UPDATE users SET plan = ?2 WHERE id = ?1", params![user_id, plan])?;
        Ok(())
    }

    // ---------- 设备 ----------

    pub fn list_devices(&self, user_id: &str) -> ApiResult<Vec<DeviceRow>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, user_id, device_name, device_id, last_login FROM devices WHERE user_id = ?1",
        )?;
        let rows = stmt
            .query_map(params![user_id], |r| {
                Ok(DeviceRow {
                    id: r.get(0)?,
                    user_id: r.get(1)?,
                    device_name: r.get(2)?,
                    device_id: r.get(3)?,
                    last_login: parse_dt(r.get::<_, String>(4)?),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// 与 Python 版一致：按 device_id 全局查找；已存在则只更新 last_login，
    /// 且 device_name 仅在非空时覆盖；user_id 不变。
    pub fn upsert_device(
        &self,
        device_id: &str,
        device_name: Option<&str>,
        user_id: &str,
    ) -> ApiResult<DeviceRow> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        let existing: Option<(String, Option<String>)> = tx
            .query_row(
                "SELECT id, device_name FROM devices WHERE device_id = ?1",
                params![device_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;

        let stamp = to_sqlite(&now());
        let id = match existing {
            Some((id, old_name)) => {
                let name = match device_name {
                    Some(n) if !n.is_empty() => Some(n.to_string()),
                    _ => old_name,
                };
                tx.execute(
                    "UPDATE devices SET last_login = ?2, device_name = ?3 WHERE device_id = ?1",
                    params![device_id, stamp, name],
                )?;
                id
            }
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO devices (id, user_id, device_name, device_id, last_login) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![id, user_id, device_name, device_id, stamp],
                )?;
                id
            }
        };
        tx.commit()?;

        let mut stmt = conn.prepare(
            "SELECT id, user_id, device_name, device_id, last_login FROM devices WHERE device_id = ?1",
        )?;
        let row = stmt.query_row(params![device_id], |r| {
            Ok(DeviceRow {
                id: r.get(0)?,
                user_id: r.get(1)?,
                device_name: r.get(2)?,
                device_id: r.get(3)?,
                last_login: parse_dt(r.get::<_, String>(4)?),
            })
        })?;
        Ok(row)
    }

    pub fn delete_device(&self, device_id: &str, user_id: &str) -> ApiResult<bool> {
        let conn = self.conn()?;
        let n = conn.execute(
            "DELETE FROM devices WHERE device_id = ?1 AND user_id = ?2",
            params![device_id, user_id],
        )?;
        Ok(n > 0)
    }

    // ---------- 后端配置 ----------

    pub fn list_configs(&self, user_id: &str) -> ApiResult<Vec<ConfigRow>> {
        let conn = self.conn()?;
        Self::list_configs_locked(&conn, user_id)
    }

    /// 不获取锁的内部实现（供事务内复用，避免 Mutex 重入死锁）
    fn list_configs_locked(conn: &Connection, user_id: &str) -> ApiResult<Vec<ConfigRow>> {
        let mut stmt = conn.prepare(
            "SELECT id, user_id, backend_url, username, auth_token, remark, alias, is_active, updated_at
             FROM backend_configs WHERE user_id = ?1",
        )?;
        let rows = stmt
            .query_map(params![user_id], |r| {
                Ok(ConfigRow {
                    id: r.get(0)?,
                    user_id: r.get(1)?,
                    backend_url: r.get(2)?,
                    username: r.get(3)?,
                    auth_token: r.get(4)?,
                    remark: r.get(5)?,
                    alias: r.get(6)?,
                    is_active: r.get::<_, i64>(7)? != 0,
                    updated_at: parse_dt(r.get::<_, String>(8)?),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// 读回消息内容（供 GET /api/sync）
    pub fn list_messages(&self, user_id: &str) -> ApiResult<Vec<MessageContentSync>> {
        let conn = self.conn()?;
        Self::list_messages_locked(&conn, user_id)
    }

    /// 读回消息内容（供 GET /api/sync）
    fn list_messages_locked(conn: &Connection, user_id: &str) -> ApiResult<Vec<MessageContentSync>> {
        let mut stmt = conn.prepare(
            "SELECT session_id, payload FROM message_contents WHERE user_id = ?1",
        )?;
        let rows = stmt
            .query_map(params![user_id], |r| {
                let session_id: String = r.get(0)?;
                let payload: String = r.get(1)?;
                let messages: Vec<serde_json::Value> = serde_json::from_str(&payload).unwrap_or_default();
                Ok(MessageContentSync { session_id, messages })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_config(
        &self,
        id: &str,
        user_id: &str,
        backend_url: &str,
        username: Option<&str>,
        auth_token: Option<&str>,
        remark: Option<&str>,
        alias: Option<&str>,
    ) -> ApiResult<ConfigRow> {
        let conn = self.conn()?;
        conn.execute(
            "INSERT INTO backend_configs (id, user_id, backend_url, username, auth_token, remark, alias, is_active, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)",
            params![
                id,
                user_id,
                backend_url,
                username,
                auth_token,
                remark,
                normalize_alias(alias),
                to_sqlite(&now())
            ],
        )?;
        Ok(ConfigRow {
            id: id.to_string(),
            user_id: user_id.to_string(),
            backend_url: backend_url.to_string(),
            username: username.map(str::to_string),
            auth_token: auth_token.map(str::to_string),
            remark: remark.map(str::to_string),
            alias: normalize_alias(alias).map(str::to_string),
            is_active: false,
            updated_at: now(),
        })
    }

    /// 部分更新：仅显式传入的字段被写入（None 表示清空）
    pub fn update_config(
        &self,
        id: &str,
        user_id: &str,
        backend_url: Option<Option<&str>>,
        username: Option<Option<&str>>,
        auth_token: Option<Option<&str>>,
        remark: Option<Option<&str>>,
        alias: Option<Option<&str>>,
    ) -> ApiResult<Option<ConfigRow>> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        let exists: Option<String> = tx
            .query_row(
                "SELECT id FROM backend_configs WHERE id = ?1 AND user_id = ?2",
                params![id, user_id],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Ok(None);
        }
        if let Some(v) = backend_url {
            tx.execute("UPDATE backend_configs SET backend_url = ?2 WHERE id = ?1", params![id, v])?;
        }
        if let Some(v) = username {
            tx.execute("UPDATE backend_configs SET username = ?2 WHERE id = ?1", params![id, v])?;
        }
        if let Some(v) = auth_token {
            tx.execute("UPDATE backend_configs SET auth_token = ?2 WHERE id = ?1", params![id, v])?;
        }
        if let Some(v) = remark {
            tx.execute("UPDATE backend_configs SET remark = ?2 WHERE id = ?1", params![id, v])?;
        }
        if let Some(v) = alias {
            let v = normalize_alias(v);
            tx.execute(
                "UPDATE backend_configs SET alias = ?2 WHERE id = ?1",
                params![id, v],
            )?;
        }
        tx.execute(
            "UPDATE backend_configs SET updated_at = ?2 WHERE id = ?1",
            params![id, to_sqlite(&now())],
        )?;
        tx.commit()?;

        let mut stmt = conn.prepare(
            "SELECT id, user_id, backend_url, username, auth_token, remark, alias, is_active, updated_at
             FROM backend_configs WHERE id = ?1",
        )?;
        let row = stmt
            .query_row(params![id], |r| {
                Ok(ConfigRow {
                    id: r.get(0)?,
                    user_id: r.get(1)?,
                    backend_url: r.get(2)?,
                    username: r.get(3)?,
                    auth_token: r.get(4)?,
                    remark: r.get(5)?,
                    alias: r.get(6)?,
                    is_active: r.get::<_, i64>(7)? != 0,
                    updated_at: parse_dt(r.get::<_, String>(8)?),
                })
            })
            .optional()?;
        Ok(row)
    }

    /// 按 id 查后端配置（**限定用户**）：别名式反代 /oc/<id> 用
    /// 必须带 user_id：反代是用户级服务，不能凭 id 借用别人的 opencode 凭据
    pub fn find_config_by_id(&self, user_id: &str, id: &str) -> ApiResult<Option<ConfigRow>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, user_id, backend_url, username, auth_token, remark, alias, is_active, updated_at
             FROM backend_configs WHERE id = ?1 AND user_id = ?2",
        )?;
        let row = stmt
            .query_row(params![id, user_id], |r| {
                Ok(ConfigRow {
                    id: r.get(0)?,
                    user_id: r.get(1)?,
                    backend_url: r.get(2)?,
                    username: r.get(3)?,
                    auth_token: r.get(4)?,
                    remark: r.get(5)?,
                    alias: r.get(6)?,
                    is_active: r.get::<_, i64>(7)? != 0,
                    updated_at: parse_dt(r.get::<_, String>(8)?),
                })
            })
            .optional()?;
        Ok(row)
    }

    /// 按别名查后端配置（限定用户）：/oc/<alias> 反代用
    pub fn find_config_by_alias(&self, user_id: &str, alias: &str) -> ApiResult<Option<ConfigRow>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, user_id, backend_url, username, auth_token, remark, alias, is_active, updated_at
             FROM backend_configs WHERE alias = ?1 AND user_id = ?2",
        )?;
        let row = stmt
            .query_row(params![alias, user_id], |r| {
                Ok(ConfigRow {
                    id: r.get(0)?,
                    user_id: r.get(1)?,
                    backend_url: r.get(2)?,
                    username: r.get(3)?,
                    auth_token: r.get(4)?,
                    remark: r.get(5)?,
                    alias: r.get(6)?,
                    is_active: r.get::<_, i64>(7)? != 0,
                    updated_at: parse_dt(r.get::<_, String>(8)?),
                })
            })
            .optional()?;
        Ok(row)
    }

    pub fn delete_config(&self, id: &str, user_id: &str) -> ApiResult<bool> {
        let conn = self.conn()?;
        let n = conn.execute(
            "DELETE FROM backend_configs WHERE id = ?1 AND user_id = ?2",
            params![id, user_id],
        )?;
        Ok(n > 0)
    }

    // ---------- 会话 ----------

    pub fn list_sessions(&self, user_id: &str) -> ApiResult<Vec<SessionRow>> {
        let conn = self.conn()?;
        Self::list_sessions_locked(&conn, user_id)
    }

    /// 不获取锁的内部实现（供事务内复用，避免 Mutex 重入死锁）
    fn list_sessions_locked(conn: &Connection, user_id: &str) -> ApiResult<Vec<SessionRow>> {
        let mut stmt = conn.prepare(
            "SELECT id, user_id, title, backend_url, backend_id, directory, remote_session_id,
                    preferred_model, last_access, created_at, updated_at
             FROM sessions WHERE user_id = ?1",
        )?;
        let rows = stmt
            .query_map(params![user_id], |r| {
                Ok(SessionRow {
                    id: r.get(0)?,
                    user_id: r.get(1)?,
                    title: r.get(2)?,
                    backend_url: r.get(3)?,
                    backend_id: r.get(4)?,
                    directory: r.get(5)?,
                    remote_session_id: r.get(6)?,
                    preferred_model: r.get(7)?,
                    last_access: r.get::<_, Option<String>>(8)?.and_then(|s| parse_dt_opt(&s)),
                    created_at: parse_dt(r.get::<_, String>(9)?),
                    updated_at: parse_dt(r.get::<_, String>(10)?),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// 批量 upsert（按 (id, user_id)）：title 仅在非 None 时覆盖
    pub fn upsert_sessions(&self, user_id: &str, items: &[crate::models::SessionCreate]) -> ApiResult<()> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        let stamp = to_sqlite(&now());
        for it in items {
            let existing: Option<String> = tx
                .query_row(
                    "SELECT id FROM sessions WHERE id = ?1 AND user_id = ?2",
                    params![it.id, user_id],
                    |r| r.get(0),
                )
                .optional()?;
            match existing {
                Some(_) => {
                    if it.title.is_some() {
                        tx.execute(
                            "UPDATE sessions SET title = ?2, updated_at = ?3 WHERE id = ?1 AND user_id = ?4",
                            params![it.id, it.title, stamp, user_id],
                        )?;
                    } else {
                        tx.execute(
                            "UPDATE sessions SET updated_at = ?2 WHERE id = ?1 AND user_id = ?3",
                            params![it.id, stamp, user_id],
                        )?;
                    }
                }
                None => {
                    tx.execute(
                        "INSERT INTO sessions (id, user_id, title, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![it.id, user_id, it.title, stamp, stamp],
                    )?;
                }
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn rename_session(&self, id: &str, user_id: &str, title: Option<&str>) -> ApiResult<bool> {
        let conn = self.conn()?;
        let n = conn.execute(
            "UPDATE sessions SET title = ?3, updated_at = ?4 WHERE id = ?1 AND user_id = ?2",
            params![id, user_id, title, to_sqlite(&now())],
        )?;
        Ok(n > 0)
    }

    // ---------- 同步（全量替换） ----------

    /// 事务内完成：按客户端 id upsert + 删除本次缺失的行；随后返回提交后的全量状态
    pub fn sync_replace(
        &self,
        user_id: &str,
        backends: &[BackendConfigSync],
        sessions: &[SessionSync],
        messages: Option<&[MessageContentSync]>,
    ) -> ApiResult<(Vec<BackendConfigSync>, Vec<SessionSync>, Vec<MessageContentSync>)> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        let stamp = to_sqlite(&now());

        // --- backends ---
        for b in backends {
            let existing: Option<String> = tx
                .query_row(
                    "SELECT id FROM backend_configs WHERE id = ?1 AND user_id = ?2",
                    params![b.id, user_id],
                    |r| r.get(0),
                )
                .optional()?;
            let alias = normalize_alias(b.alias.as_deref());
            if existing.is_some() {
                tx.execute(
                    "UPDATE backend_configs SET backend_url = ?2, username = ?3, auth_token = ?4,
                            remark = ?5, alias = ?6, updated_at = ?7 WHERE id = ?1 AND user_id = ?8",
                    params![
                        b.id, b.backend_url, b.username, b.auth_token, b.remark, alias, stamp, user_id
                    ],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO backend_configs (id, user_id, backend_url, username, auth_token, remark, alias, is_active, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)",
                    params![
                        b.id, user_id, b.backend_url, b.username, b.auth_token, b.remark, alias, stamp
                    ],
                )?;
            }
        }
        // 删除本次 payload 中缺失的行
        tx.execute(
            "DELETE FROM backend_configs WHERE user_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))",
            params![user_id, serde_json::to_string(&backends.iter().map(|b| &b.id).collect::<Vec<_>>())?],
        )?;

        // --- 消息内容（可选段：payload 未带 messages → 不动已有数据） ---
        if let Some(msgs) = messages {
            for m in msgs {
                let payload = serde_json::to_string(&m.messages)?;
                tx.execute(
                    "INSERT INTO message_contents (session_id, user_id, payload, updated_at)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(session_id) DO UPDATE SET payload = ?3, updated_at = ?4
                     WHERE message_contents.user_id = ?2",
                    params![m.session_id, user_id, payload, stamp],
                )?;
            }
            // 全量替换：本次 payload 中没有的会话消息删除
            tx.execute(
                "DELETE FROM message_contents WHERE user_id = ?1 AND session_id NOT IN (SELECT value FROM json_each(?2))",
                params![user_id, serde_json::to_string(&msgs.iter().map(|m| &m.session_id).collect::<Vec<_>>())?],
            )?;
        }

        // --- sessions ---
        for s in sessions {
            let existing: Option<String> = tx
                .query_row(
                    "SELECT id FROM sessions WHERE id = ?1 AND user_id = ?2",
                    params![s.id, user_id],
                    |r| r.get(0),
                )
                .optional()?;
            let last_access = s
                .last_access
                .as_deref()
                .and_then(crate::datetime::parse_iso)
                .map(|d| to_sqlite(&d));
            if existing.is_some() {
                tx.execute(
                    "UPDATE sessions SET title = ?2, backend_url = ?3, backend_id = ?4, directory = ?5,
                            remote_session_id = ?6, preferred_model = ?7, last_access = ?8, updated_at = ?9
                     WHERE id = ?1 AND user_id = ?10",
                    params![
                        s.id, s.title, s.backend_url, s.backend_id, s.directory,
                        s.remote_session_id, s.preferred_model, last_access, stamp, user_id
                    ],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO sessions (id, user_id, title, backend_url, backend_id, directory,
                            remote_session_id, preferred_model, last_access, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        s.id, user_id, s.title, s.backend_url, s.backend_id, s.directory,
                        s.remote_session_id, s.preferred_model, last_access, stamp, stamp
                    ],
                )?;
            }
        }
        tx.execute(
            "DELETE FROM sessions WHERE user_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))",
            params![user_id, serde_json::to_string(&sessions.iter().map(|s| &s.id).collect::<Vec<_>>())?],
        )?;

        tx.commit()?;

        // 提交后重新读取全量（复用同一把锁，不能调用会重新加锁的公开方法）
        let backends_out = Self::list_configs_locked(&conn, user_id)?
            .into_iter()
            .map(|r| BackendConfigSync {
                id: r.id,
                backend_url: r.backend_url,
                username: r.username,
                auth_token: r.auth_token,
                remark: r.remark,
                alias: r.alias,
            })
            .collect();
        let messages_out = Self::list_messages_locked(&conn, user_id)?;
        let sessions_out = Self::list_sessions_locked(&conn, user_id)?
            .into_iter()
            .map(|r| SessionSync {
                id: r.id,
                title: r.title,
                backend_url: r.backend_url,
                backend_id: r.backend_id,
                directory: r.directory,
                remote_session_id: r.remote_session_id,
                preferred_model: r.preferred_model,
                last_access: r.last_access.map(|d| to_iso(&d)),
            })
            .collect();
        Ok((backends_out, sessions_out, messages_out))
    }
}

// ---------- 行 → DTO ----------

pub fn user_response(u: &UserRow) -> UserResponse {
    UserResponse {
        username: u.username.clone(),
        id: u.id.clone(),
        plan: u.plan.clone(),
        created_at: to_iso(&u.created_at),
    }
}

pub fn device_response(d: &DeviceRow) -> DeviceResponse {
    DeviceResponse {
        device_id: d.device_id.clone(),
        device_name: d.device_name.clone(),
        id: d.id.clone(),
        user_id: d.user_id.clone(),
        last_login: to_iso(&d.last_login),
    }
}

pub fn config_response(c: &ConfigRow) -> BackendConfigResponse {
    BackendConfigResponse {
        backend_url: c.backend_url.clone(),
        username: c.username.clone(),
        auth_token: c.auth_token.clone(),
        remark: c.remark.clone(),
        id: c.id.clone(),
        user_id: c.user_id.clone(),
        alias: c.alias.clone(),
        is_active: c.is_active,
        updated_at: to_iso(&c.updated_at),
    }
}

pub fn session_response(s: &SessionRow) -> SessionResponse {
    SessionResponse {
        id: s.id.clone(),
        title: s.title.clone(),
        user_id: s.user_id.clone(),
        backend_url: s.backend_url.clone(),
        backend_id: s.backend_id.clone(),
        directory: s.directory.clone(),
        remote_session_id: s.remote_session_id.clone(),
        preferred_model: s.preferred_model.clone(),
        last_access: s.last_access.map(|d| to_iso(&d)),
        created_at: to_iso(&s.created_at),
        updated_at: to_iso(&s.updated_at),
    }
}

// ---------- 时间解析辅助 ----------

fn parse_dt(raw: String) -> NaiveDateTime {
    parse_dt_opt(&raw).unwrap_or_else(now)
}

fn parse_dt_opt(raw: &str) -> Option<NaiveDateTime> {
    crate::datetime::parse_sqlite(raw)
}
