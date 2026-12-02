// 数据模型：请求/响应 DTO（字段顺序与 Python 版 response_model 对齐）
use serde::{Deserialize, Serialize};

// ---------- 用户 ----------

/// 对应 Python 的 UserResponse：username, id, plan, created_at
#[derive(Debug, Serialize)]
pub struct UserResponse {
    pub username: String,
    pub id: String,
    pub plan: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct UserCreate {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct Token {
    pub access_token: String,
    pub token_type: String,
}

#[derive(Debug, Deserialize)]
pub struct RedeemRequest {
    pub code: String,
}

// ---------- 设备 ----------

/// 对应 Python 的 DeviceResponse：device_id, device_name, id, user_id, last_login
#[derive(Debug, Serialize)]
pub struct DeviceResponse {
    pub device_id: String,
    pub device_name: Option<String>,
    pub id: String,
    pub user_id: String,
    pub last_login: String,
}

#[derive(Debug, Deserialize)]
pub struct DeviceCreate {
    pub device_id: String,
    #[serde(default)]
    pub device_name: Option<String>,
}

// ---------- 后端配置 ----------

/// 对应 Python 的 BackendConfigResponse
#[derive(Debug, Serialize)]
pub struct BackendConfigResponse {
    pub backend_url: String,
    pub username: Option<String>,
    pub auth_token: Option<String>,
    pub remark: Option<String>,
    pub id: String,
    pub user_id: String,
    /// 别名（用户内唯一）：/oc/<alias> 反代时用它定位后端
    pub alias: Option<String>,
    pub is_active: bool,
    pub updated_at: String,
}

/// 同步用的精简结构（BackendConfigSync）：id, backend_url, username, auth_token, remark
/// alias 为可选扩展字段（老客户端不传 → 服务端按缺省处理，契约向后兼容）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackendConfigSync {
    pub id: String,
    pub backend_url: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub auth_token: Option<String>,
    #[serde(default)]
    pub remark: Option<String>,
    #[serde(default)]
    pub alias: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct BackendConfigCreate {
    pub backend_url: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub auth_token: Option<String>,
    #[serde(default)]
    pub remark: Option<String>,
    #[serde(default)]
    pub alias: Option<String>,
}

/// 全部字段可选；需区分"缺省"与"显式 null"（显式 null 表示清空该列）
#[derive(Debug, Deserialize)]
pub struct BackendConfigUpdate {
    #[serde(default, deserialize_with = "double_option")]
    pub backend_url: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub username: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub auth_token: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub remark: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub alias: Option<Option<String>>,
}

/// serde 的双层 Option：缺省 → None，显式 null → Some(None)，有值 → Some(Some(v))
fn double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

// ---------- 会话 ----------

/// 对应 Python 的 SessionResponse
#[derive(Debug, Serialize)]
pub struct SessionResponse {
    pub id: String,
    pub title: Option<String>,
    pub user_id: String,
    pub backend_url: Option<String>,
    pub backend_id: Option<String>,
    pub directory: Option<String>,
    pub remote_session_id: Option<String>,
    pub preferred_model: Option<String>,
    pub last_access: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// 同步用的精简结构（SessionSync）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSync {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub backend_url: Option<String>,
    #[serde(default)]
    pub backend_id: Option<String>,
    #[serde(default)]
    pub directory: Option<String>,
    #[serde(default)]
    pub remote_session_id: Option<String>,
    #[serde(default)]
    pub preferred_model: Option<String>,
    #[serde(default)]
    pub last_access: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SessionCreate {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SessionUpdate {
    #[serde(default)]
    pub title: Option<String>,
}

// ---------- 同步 ----------

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncResponse {
    pub backends: Vec<BackendConfigSync>,
    pub sessions: Vec<SessionSync>,
    /// 消息内容（可选扩展）：老客户端不传/不收，字段缺省即为空
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub messages: Vec<MessageContentSync>,
}

#[derive(Debug, Deserialize)]
pub struct SyncRequest {
    pub backends: Vec<BackendConfigSync>,
    pub sessions: Vec<SessionSync>,
    /// 消息内容（可选扩展）：缺省 → 服务端不动已有消息（老客户端兼容）
    #[serde(default)]
    pub messages: Option<Vec<MessageContentSync>>,
}

/// 一个会话的消息内容（原样 JSON，透传给客户端写回本地缓存）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageContentSync {
    pub session_id: String,
    pub messages: Vec<serde_json::Value>,
}

#[derive(Debug, Serialize)]
pub struct OkResponse {
    pub ok: bool,
}

impl Default for OkResponse {
    fn default() -> Self {
        Self { ok: true }
    }
}
