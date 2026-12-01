// 时间处理：与 SQLAlchemy(SQLite DATETIME) + pydantic 的序列化行为对齐
//
// SQLite 存储：naive UTC，文本 "YYYY-MM-DD HH:MM:SS.ffffff"（空格分隔，无时区）
// JSON 输出：ISO-8601 naive，"YYYY-MM-DDTHH:MM:SS[.ffffff]"（微秒为 0 时省略小数部分）
use chrono::{DateTime, NaiveDateTime, Utc};

/// 当前时间（naive UTC）
pub fn now() -> NaiveDateTime {
    Utc::now().naive_utc()
}

/// → SQLite DATETIME 文本
pub fn to_sqlite(dt: &NaiveDateTime) -> String {
    dt.format("%Y-%m-%d %H:%M:%S%.6f").to_string()
}

/// → ISO-8601（naive，无 Z）
pub fn to_iso(dt: &NaiveDateTime) -> String {
    let has_micros = dt.and_utc().timestamp_subsec_micros() != 0;
    if has_micros {
        dt.format("%Y-%m-%dT%H:%M:%S%.6f").to_string()
    } else {
        dt.format("%Y-%m-%dT%H:%M:%S").to_string()
    }
}

/// 解析 SQLite DATETIME 文本（兼容 "YYYY-MM-DD HH:MM:SS[.ffffff]" 与 ISO "T"/"Z" 形式）
pub fn parse_sqlite(raw: &str) -> Option<NaiveDateTime> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    // "2026-05-23T15:24:56.882653Z" → 去掉 Z；"T" → 空格
    let normalized = s.trim_end_matches('Z').replace('T', " ");
    for fmt in ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"] {
        if let Ok(dt) = NaiveDateTime::parse_from_str(&normalized, fmt) {
            return Some(dt);
        }
    }
    // 带偏移量
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.naive_utc());
    }
    None
}

/// 解析 ISO-8601（客户端推送的 last_access 形如 "2026-06-01T12:00:00.000Z"）
pub fn parse_iso(raw: &str) -> Option<NaiveDateTime> {
    parse_sqlite(raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_roundtrip() {
        let dt = NaiveDateTime::parse_from_str("2026-05-23 15:24:56.882653", "%Y-%m-%d %H:%M:%S%.6f").unwrap();
        assert_eq!(to_sqlite(&dt), "2026-05-23 15:24:56.882653");
        assert_eq!(to_iso(&dt), "2026-05-23T15:24:56.882653");
    }

    #[test]
    fn iso_omits_zero_micros_like_pydantic() {
        let dt = NaiveDateTime::parse_from_str("2026-06-01 12:00:00", "%Y-%m-%d %H:%M:%S").unwrap();
        assert_eq!(to_iso(&dt), "2026-06-01T12:00:00");
    }

    #[test]
    fn parses_client_iso_with_z() {
        let dt = parse_iso("2026-06-01T12:00:00.000Z").unwrap();
        assert_eq!(to_iso(&dt), "2026-06-01T12:00:00");
    }
}
