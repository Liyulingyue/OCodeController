// 账户 API：/api/{auth,devices,configs,sessions,sync}
// 路径与响应体与旧 Python 版保持一致（PWA 客户端零改动）
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use serde::Deserialize;

use crate::auth::{create_token, hash_password, verify_password, AuthUser};
use crate::db::user_response;
use crate::error::{ApiError, ApiResult};
use crate::models::*;
use crate::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/meta", get(meta))
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login))
        .route("/api/auth/me", get(me))
        .route("/api/auth/redeem", post(redeem))
        .route("/api/devices", get(list_devices).post(create_device))
        .route("/api/devices/{device_id}", delete(delete_device))
        .route("/api/configs", get(list_configs).post(create_config))
        .route("/api/configs/{config_id}", put(update_config).delete(delete_config))
        .route("/api/sessions", get(list_sessions).post(upsert_sessions))
        .route("/api/sessions/{session_id}", put(rename_session))
        .route("/api/sync", get(get_sync).put(put_sync))
}

// ---------- 能力位 ----------

/// 服务器能力位（公开、无需登录）：PWA 据此决定是否展示登录/注册入口。
/// 部署方可用 ALLOW_LOGIN / ALLOW_REGISTER 关闭相应能力。
async fn meta(State(state): State<AppState>) -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "allow_login": state.config.allow_login,
            "allow_register": state.config.allow_register,
        })),
    )
}

// ---------- auth ----------

async fn register(
    State(state): State<AppState>,
    Json(body): Json<UserCreate>,
) -> ApiResult<impl IntoResponse> {
    if !state.config.allow_register {
        return Err(ApiError::detail(
            StatusCode::FORBIDDEN,
            "该服务器未开放注册",
        ));
    }
    if state.db.find_user_by_username(&body.username)?.is_some() {
        return Err(ApiError::bad_request("Username already exists"));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let hash = hash_password(&body.password)?;
    state.db.create_user(&id, &body.username, &hash)?;
    let user = state
        .db
        .find_user_by_id(&id)?
        .ok_or_else(|| ApiError::internal("user creation failed"))?;
    Ok((StatusCode::OK, Json(user_response(&user))))
}

/// OAuth2 密码表单（application/x-www-form-urlencoded），与 FastAPI OAuth2PasswordRequestForm 一致
#[derive(Debug, Deserialize)]
pub struct LoginForm {
    username: String,
    password: String,
}

async fn login(
    State(state): State<AppState>,
    axum::extract::Form(form): axum::extract::Form<LoginForm>,
) -> ApiResult<impl IntoResponse> {
    if !state.config.allow_login {
        return Err(ApiError::detail(
            StatusCode::FORBIDDEN,
            "该服务器未开放登录",
        ));
    }
    let user = state.db.find_user_by_username(&form.username)?;
    let ok = match &user {
        Some(u) => verify_password(&form.password, &u.password_hash),
        None => false,
    };
    if !ok {
        // 注意：不带 WWW-Authenticate（与旧版一致）
        return Err(ApiError::detail(StatusCode::UNAUTHORIZED, "Incorrect username or password"));
    }
    let user = user.unwrap();
    let token = create_token(
        &user.id,
        &state.config.secret_key,
        state.config.token_expire_minutes,
    )?;
    Ok((
        StatusCode::OK,
        Json(Token { access_token: token, token_type: "bearer".to_string() }),
    ))
}

async fn me(State(state): State<AppState>, user: AuthUser) -> ApiResult<impl IntoResponse> {
    let row = state
        .db
        .find_user_by_id(&user.id)?
        .ok_or_else(|| ApiError::unauthorized("Could not validate credentials"))?;
    Ok((StatusCode::OK, Json(user_response(&row))))
}

async fn redeem(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<RedeemRequest>,
) -> ApiResult<impl IntoResponse> {
    let code = body.code.trim().to_uppercase();
    if code.is_empty() {
        return Err(ApiError::bad_request("请输入兑换码"));
    }
    let new_plan = if code == state.config.redeem_vip {
        "vip"
    } else if code == state.config.redeem_member {
        "member"
    } else {
        return Err(ApiError::not_found("兑换码无效"));
    };
    if user.plan.as_deref() == Some(new_plan) {
        return Err(ApiError::bad_request(format!("已经是 {new_plan} 用户")));
    }
    state.db.set_user_plan(&user.id, new_plan)?;
    Ok((
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "old_plan": user.plan,
            "new_plan": new_plan,
        })),
    ))
}

// ---------- devices ----------

async fn list_devices(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<impl IntoResponse> {
    let rows = state.db.list_devices(&user.id)?;
    let out: Vec<DeviceResponse> = rows.iter().map(crate::db::device_response).collect();
    Ok((StatusCode::OK, Json(out)))
}

async fn create_device(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<DeviceCreate>,
) -> ApiResult<impl IntoResponse> {
    let row = state
        .db
        .upsert_device(&body.device_id, body.device_name.as_deref(), &user.id)?;
    Ok((StatusCode::OK, Json(crate::db::device_response(&row))))
}

async fn delete_device(
    State(state): State<AppState>,
    user: AuthUser,
    Path(device_id): Path<String>,
) -> ApiResult<impl IntoResponse> {
    if !state.db.delete_device(&device_id, &user.id)? {
        return Err(ApiError::not_found("Device not found"));
    }
    Ok((StatusCode::OK, Json(OkResponse::default())))
}

// ---------- configs ----------

async fn list_configs(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<impl IntoResponse> {
    let rows = state.db.list_configs(&user.id)?;
    let out: Vec<BackendConfigResponse> = rows.iter().map(crate::db::config_response).collect();
    Ok((StatusCode::OK, Json(out)))
}

async fn create_config(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<BackendConfigCreate>,
) -> ApiResult<impl IntoResponse> {
    let id = uuid::Uuid::new_v4().to_string();
    let alias = crate::db::normalize_alias(body.alias.as_deref());
    if let Some(a) = alias {
        if !crate::db::valid_alias(a) {
            return Err(ApiError::bad_request(
                "alias 仅允许字母/数字/-/_，长度 ≤ 32",
            ));
        }
    }
    let row = state.db.create_config(
        &id,
        &user.id,
        &body.backend_url,
        body.username.as_deref(),
        body.auth_token.as_deref(),
        body.remark.as_deref(),
        alias,
    )?;
    Ok((StatusCode::OK, Json(crate::db::config_response(&row))))
}

async fn update_config(
    State(state): State<AppState>,
    user: AuthUser,
    Path(config_id): Path<String>,
    Json(body): Json<BackendConfigUpdate>,
) -> ApiResult<impl IntoResponse> {
    if let Some(v) = body.alias.as_ref().and_then(|v| v.as_deref()) {
        if !crate::db::valid_alias(v) {
            return Err(ApiError::bad_request(
                "alias 仅允许字母/数字/-/_，长度 ≤ 32",
            ));
        }
    }
    let row = state.db.update_config(
        &config_id,
        &user.id,
        body.backend_url.as_ref().map(|v| v.as_deref()),
        body.username.as_ref().map(|v| v.as_deref()),
        body.auth_token.as_ref().map(|v| v.as_deref()),
        body.remark.as_ref().map(|v| v.as_deref()),
        body.alias.as_ref().map(|v| v.as_deref()),
    )?;
    match row {
        Some(r) => Ok((StatusCode::OK, Json(crate::db::config_response(&r)))),
        None => Err(ApiError::not_found("Config not found")),
    }
}

async fn delete_config(
    State(state): State<AppState>,
    user: AuthUser,
    Path(config_id): Path<String>,
) -> ApiResult<impl IntoResponse> {
    if !state.db.delete_config(&config_id, &user.id)? {
        return Err(ApiError::not_found("Config not found"));
    }
    Ok((StatusCode::OK, Json(OkResponse::default())))
}

// ---------- sessions ----------

async fn list_sessions(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<impl IntoResponse> {
    let rows = state.db.list_sessions(&user.id)?;
    let out: Vec<SessionResponse> = rows.iter().map(crate::db::session_response).collect();
    Ok((StatusCode::OK, Json(out)))
}

/// 请求体是 JSON 数组（与旧版一致），返回该用户的全部会话
async fn upsert_sessions(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<Vec<SessionCreate>>,
) -> ApiResult<impl IntoResponse> {
    state.db.upsert_sessions(&user.id, &body)?;
    let rows = state.db.list_sessions(&user.id)?;
    let out: Vec<SessionResponse> = rows.iter().map(crate::db::session_response).collect();
    Ok((StatusCode::OK, Json(out)))
}

async fn rename_session(
    State(state): State<AppState>,
    user: AuthUser,
    Path(session_id): Path<String>,
    Json(body): Json<SessionUpdate>,
) -> ApiResult<impl IntoResponse> {
    if !state.db.rename_session(&session_id, &user.id, body.title.as_deref())? {
        return Err(ApiError::not_found("Session not found"));
    }
    let rows = state.db.list_sessions(&user.id)?;
    let row = rows
        .into_iter()
        .find(|r| r.id == session_id)
        .ok_or_else(|| ApiError::not_found("Session not found"))?;
    Ok((StatusCode::OK, Json(crate::db::session_response(&row))))
}

// ---------- sync ----------

async fn get_sync(State(state): State<AppState>, user: AuthUser) -> ApiResult<impl IntoResponse> {
    let backends = state
        .db
        .list_configs(&user.id)?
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
    let messages = state.db.list_messages(&user.id)?;
    let sessions = state
        .db
        .list_sessions(&user.id)?
        .into_iter()
        .map(|r| SessionSync {
            id: r.id,
            title: r.title,
            backend_url: r.backend_url,
            backend_id: r.backend_id,
            directory: r.directory,
            remote_session_id: r.remote_session_id,
            preferred_model: r.preferred_model,
            last_access: r.last_access.map(|d| crate::datetime::to_iso(&d)),
        })
        .collect();
    Ok((StatusCode::OK, Json(SyncResponse { backends, sessions, messages })))
}

/// 全量替换：upsert + 删除缺失项（推空数组即清空该类）
async fn put_sync(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<SyncRequest>,
) -> ApiResult<impl IntoResponse> {
    // 别名校验：字符集 + 用户内唯一（唯一性最终由数据库唯一索引兜底）
    let mut seen: Vec<&str> = Vec::new();
    for b in &body.backends {
        if let Some(a) = crate::db::normalize_alias(b.alias.as_deref()) {
            if !crate::db::valid_alias(a) {
                return Err(ApiError::bad_request(
                    "alias 仅允许字母/数字/-/_，长度 ≤ 32",
                ));
            }
            if seen.contains(&a) {
                return Err(ApiError::bad_request(format!("alias 重复：{a}")));
            }
            seen.push(a);
        }
    }
    let (backends, sessions, messages) = state.db.sync_replace(
        &user.id,
        &body.backends,
        &body.sessions,
        body.messages.as_deref(),
    )?;
    Ok((StatusCode::OK, Json(SyncResponse { backends, sessions, messages })))
}
