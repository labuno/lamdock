#[cfg(target_os = "macos")]
#[test]
fn checks_os_exit_even_when_an_application_object_would_still_be_cached() {
    use super::macos::wait_for_exit;
    use std::process::Command;
    use std::time::Duration;

    let mut child = Command::new("/usr/bin/true").spawn().unwrap();
    let pid = child.id() as i32;
    child.wait().unwrap();
    assert!(wait_for_exit(&[pid], Duration::ZERO).is_ok());
    assert!(wait_for_exit(&[], Duration::ZERO).is_ok());
    let error = wait_for_exit(&[std::process::id() as i32], Duration::ZERO).unwrap_err();
    assert_eq!(error.code, "ANTIGRAVITY_APP_QUIT_FAILED");
}

#[cfg(target_os = "macos")]
#[test]
fn loads_current_and_legacy_vault_records_and_rejects_conflicting_identity() {
    use super::macos::decode_saved_session;
    use serde_json::json;
    let email = "a@example.test";
    let login = json!({"id_token_email": email, "token": {"refresh_token": "fixture"}}).to_string();
    let mut row = json!({"shared_login": login});
    let read = |row: &serde_json::Value| decode_saved_session(&serde_json::to_vec(row).unwrap());
    assert_eq!(read(&row).unwrap().email(), email);
    row["auth_status"] = json!(json!({"email": email}).to_string());
    assert!(read(&row).is_err());
    row["oauth_topic"] = json!("legacy");
    assert_eq!(read(&row).unwrap().email(), email);
    row["auth_status"] = json!(json!({"email": "b@example.test"}).to_string());
    assert!(read(&row).is_err());
}
