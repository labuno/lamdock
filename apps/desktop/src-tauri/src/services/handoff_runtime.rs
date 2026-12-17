use super::error::{AppError, Result};
use serde_json::Value;
use std::path::Path;

pub(crate) fn sync_thread_provider(home: &Path, session_id: &str, provider: &str) -> Result<()> {
    let path = home.join("state_5.sqlite");
    if !path.exists() {
        return Ok(());
    }
    sync_existing_thread_provider(&path, session_id, provider)
        .map_err(|error| AppError::new("CODEX_SESSION_DB_ERROR", error.to_string()))
}

fn sync_existing_thread_provider(
    path: &Path,
    session_id: &str,
    provider: &str,
) -> rusqlite::Result<()> {
    let db =
        rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    let has_threads: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='threads')",
        [],
        |row| row.get(0),
    )?;
    if !has_threads {
        return Ok(());
    }
    // Codex can use this cached binding even after the rollout header is projected.
    db.execute(
        "UPDATE threads SET model_provider=?1 WHERE id=?2 AND model_provider<>?1",
        rusqlite::params![provider, session_id],
    )?;
    Ok(())
}

pub(crate) fn project_history(bytes: &[u8], session_id: &str, provider: &str) -> Result<Vec<u8>> {
    rewrite_history(bytes, session_id, Some(provider))
}

pub(crate) fn history_identity(bytes: &[u8], session_id: &str) -> Result<Vec<u8>> {
    rewrite_history(bytes, session_id, None)
}

fn rewrite_history(bytes: &[u8], session_id: &str, provider: Option<&str>) -> Result<Vec<u8>> {
    let mut output = Vec::with_capacity(bytes.len());
    for (index, line) in bytes.split_inclusive(|byte| *byte == b'\n').enumerate() {
        if index != 0
            && !line
                .windows(b"thread_settings_applied".len())
                .any(|window| window == b"thread_settings_applied")
        {
            output.extend_from_slice(line);
            continue;
        }
        let mut item: Value = serde_json::from_slice(line)
            .map_err(|error| AppError::new("SESSION_METADATA_INVALID", error.to_string()))?;
        if rewrite_provider(&mut item, session_id, provider)? {
            serde_json::to_writer(&mut output, &item)
                .map_err(|error| AppError::new("SESSION_METADATA_INVALID", error.to_string()))?;
            let ending = if line.ends_with(b"\r\n") {
                &b"\r\n"[..]
            } else if line.ends_with(b"\n") {
                &b"\n"[..]
            } else {
                &[]
            };
            output.extend_from_slice(ending);
        } else {
            output.extend_from_slice(line);
        }
    }
    Ok(output)
}

fn rewrite_provider(item: &mut Value, session_id: &str, provider: Option<&str>) -> Result<bool> {
    if item["type"] == "session_meta" {
        return rewrite_header(item, provider);
    }
    if item["type"] != "event_msg" || item["payload"]["type"] != "thread_settings_applied" {
        return Ok(false);
    }
    if item["payload"]["thread_id"]
        .as_str()
        .is_some_and(|owner| owner != session_id)
    {
        return Ok(false);
    }
    let Some(settings) = item["payload"]["thread_settings"].as_object_mut() else {
        return Ok(false);
    };
    let key = "model_provider_id";
    match (provider, settings.get(key).and_then(Value::as_str)) {
        (Some(target), Some(current)) if current != target => {
            settings.insert(key.into(), Value::String(target.into()));
            Ok(true)
        }
        (None, Some(_)) => Ok(settings.remove(key).is_some()),
        _ => Ok(false),
    }
}

fn rewrite_header(item: &mut Value, provider: Option<&str>) -> Result<bool> {
    let payload = item["payload"].as_object_mut().ok_or_else(|| {
        AppError::new(
            "SESSION_METADATA_INVALID",
            "session_meta payload must be an object",
        )
    })?;
    let Some(provider) = provider else {
        payload.remove("model_provider");
        payload.remove("lam_original_model_provider");
        return Ok(true);
    };
    let original = payload
        .get("model_provider")
        .and_then(Value::as_str)
        .unwrap_or("openai");
    if original == provider {
        return Ok(false);
    }
    let original = original.to_owned();
    payload
        .entry("lam_original_model_provider")
        .or_insert(Value::String(original));
    payload.insert("model_provider".into(), Value::String(provider.into()));
    Ok(true)
}

pub(crate) fn portable_transcript(bytes: &[u8]) -> Result<String> {
    let mut transcript = String::new();
    for line in bytes.split(|byte| *byte == b'\n') {
        let Ok(item) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        if item["type"] != "response_item" || item["payload"]["type"] != "message" {
            continue;
        }
        let message = &item["payload"];
        let role = match message["role"].as_str() {
            Some("user") => "User",
            Some("assistant") => "Assistant",
            _ => continue,
        };
        let content = message_text(&message["content"]);
        if !content.trim().is_empty() {
            transcript.push_str(&format!("## {role}\n\n{content}\n\n"));
        }
    }
    if transcript.is_empty() {
        return Err(AppError::new(
            "RELAY_SUMMARY_EMPTY",
            "No conversation text is available for a summary.",
        ));
    }
    Ok(transcript)
}

fn message_text(content: &Value) -> String {
    if let Some(text) = content.as_str() {
        return text.to_owned();
    }
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter(|part| matches!(part["type"].as_str(), Some("input_text" | "output_text")))
        .filter_map(|part| part["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}
