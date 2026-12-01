// 鉴权：bcrypt 口令散列 + JWT(HS256) 签发/校验 + axum 提取器
use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use chrono::Utc;
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};

use crate::db::Db;
use crate::error::ApiError;

/// 与 Python 版一致：bcrypt 默认 12 轮，$2b$ 前缀
pub const BCRYPT_COST: u32 = 12;

pub fn hash_password(password: &str) -> Result<String, ApiError> {
    bcrypt::hash(password, BCRYPT_COST)
        .map_err(|e| {
            tracing::error!(error = %e, "bcrypt hash failed");
            ApiError::internal("password hashing failed")
        })
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    bcrypt::verify(password, hash).unwrap_or(false)
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub exp: i64,
}

pub fn create_token(user_id: &str, secret: &str, expire_minutes: i64) -> Result<String, ApiError> {
    let exp = Utc::now().timestamp() + expire_minutes * 60;
    let claims = Claims { sub: user_id.to_string(), exp };
    encode(&Header::new(Algorithm::HS256), &claims, &EncodingKey::from_secret(secret.as_bytes()))
        .map_err(|e| {
            tracing::error!(error = %e, "jwt encode failed");
            ApiError::internal("token creation failed")
        })
}

/// 校验 token → 返回 sub（用户 id）。失败一律 401 "Could not validate credentials"
pub fn decode_token(token: &str, secret: &str) -> Result<String, ApiError> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.required_spec_claims.insert("sub".to_string());
    validation.leeway = 0;
    match decode::<Claims>(token, &DecodingKey::from_secret(secret.as_bytes()), &validation) {
        Ok(data) => Ok(data.claims.sub),
        Err(e) => {
            tracing::debug!(error = %e, "jwt validation failed");
            Err(ApiError::unauthorized("Could not validate credentials"))
        }
    }
}

/// 已认证用户
#[derive(Debug, Clone)]
pub struct AuthUser {
    pub id: String,
    pub username: String,
    pub plan: Option<String>,
}

impl FromRequestParts<crate::AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &crate::AppState,
    ) -> Result<Self, Self::Rejection> {
        let header_value = parts
            .headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| ApiError::unauthorized("Not authenticated"))?;

        let token = header_value
            .strip_prefix("Bearer ")
            .or_else(|| header_value.strip_prefix("bearer "))
            .ok_or_else(|| ApiError::unauthorized("Not authenticated"))?
            .trim();

        if token.is_empty() {
            return Err(ApiError::unauthorized("Not authenticated"));
        }

        let user_id = decode_token(token, &state.config.secret_key)?;
        let db: &Db = &state.db;
        let user = db
            .find_user_by_id(&user_id)
            .map_err(|_| ApiError::unauthorized("Could not validate credentials"))?
            .ok_or_else(|| ApiError::unauthorized("Could not validate credentials"))?;

        Ok(AuthUser { id: user.id, username: user.username, plan: user.plan })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bcrypt_hash_is_2b_12() {
        let h = hash_password("hunter2").unwrap();
        assert!(h.starts_with("$2b$12$"), "unexpected hash prefix: {h}");
        assert!(verify_password("hunter2", &h));
        assert!(!verify_password("wrong", &h));
    }

    #[test]
    fn bcrypt_verifies_python_generated_hash() {
        // 由 Python 的 bcrypt.hashpw(b"cross-impl-check", bcrypt.gensalt()) 生成：
        // 跨实现兼容的关键（Rust 生成的哈希也必须能被 Python 验证）
        let h = "$2b$12$u555GaKFqSJlDE7qnWuCQem1rnSjW95.gStdynWgidRv99d53WwR6";
        assert!(verify_password("cross-impl-check", h));
        assert!(!verify_password("wrong-password", h));
    }

    #[test]
    fn jwt_roundtrip_and_expiry() {
        let secret = "s3cret";
        let tok = create_token("user-1", secret, 60).unwrap();
        assert_eq!(decode_token(&tok, secret).unwrap(), "user-1");
        // 错误的密钥 → 401
        assert!(decode_token(&tok, "other").is_err());
    }

    #[test]
    fn jwt_payload_order_matches_python() {
        let tok = create_token("abc", "k", 60).unwrap();
        let payload = tok.split('.').nth(1).unwrap();
        // base64url 解码后应为 {"sub":"abc","exp":...}
        use base64_dec::decode_url;
        let raw = String::from_utf8(decode_url(payload).unwrap()).unwrap();
        assert!(raw.starts_with("{\"sub\":\"abc\",\"exp\":"), "got {raw}");
    }

    /// 极简 base64url 解码（测试用，避免额外依赖）
    mod base64_dec {
        pub fn decode_url(s: &str) -> Option<Vec<u8>> {
            let mut t = s.replace('-', "+").replace('_', "/");
            while t.len() % 4 != 0 {
                t.push('=');
            }
            const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let mut out = Vec::new();
            let mut buf = 0u32;
            let mut bits = 0u32;
            for c in t.bytes() {
                if c == b'=' {
                    break;
                }
                let v = TABLE.iter().position(|x| *x == c)? as u32;
                buf = (buf << 6) | v;
                bits += 6;
                if bits >= 8 {
                    bits -= 8;
                    out.push((buf >> bits) as u8);
                }
            }
            Some(out)
        }
    }
}
