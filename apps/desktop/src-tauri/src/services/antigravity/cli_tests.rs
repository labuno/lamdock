use super::*;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::time::{Duration, Instant};

fn write_fake_cli(dir: &Path, body: &str) -> PathBuf {
    let script = dir.join("fake-agy");
    fs::write(&script, format!("#!/bin/sh\n{body}\n")).unwrap();
    fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
    script
}

#[test]
fn parses_valid_usage_json_from_cli() {
    let dir = tempfile::tempdir().unwrap();
    let script = write_fake_cli(
        dir.path(),
        r#"printf '%s\n' '{"status":"SUCCESS","command":{"name":"usage","data":{"description":"desc","groups":[{"name":"Gemini Models","buckets":[{"name":"5h","window":"5h","remaining_fraction":0.8}]}]}}}'"#,
    );

    let quota = run_quota_command(&script, Some(dir.path()), Duration::from_secs(5)).unwrap();
    assert!(quota.ok);
    assert_eq!(quota.groups.len(), 1);
    assert_eq!(quota.groups[0].display_name, "Gemini Models");
    assert_eq!(quota.groups[0].buckets[0].remaining_fraction, Some(0.8));
}

#[test]
fn blocks_browser_launch_and_aborts_immediately_when_cli_tries_to_open_oauth() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("real-browser-opened");
    let script = write_fake_cli(
        dir.path(),
        &format!(
            r#"
open "https://accounts.google.com/o/oauth2/auth?access_type=offline" && touch "{}"
sleep 30
"#,
            marker.display()
        ),
    );

    let started = Instant::now();
    let result = run_quota_command(&script, Some(dir.path()), Duration::from_secs(10));
    assert!(result.is_err());
    assert!(!marker.exists(), "browser open command must not succeed");
    assert!(
        started.elapsed() < Duration::from_secs(3),
        "must abort promptly instead of waiting on sleep/auth timeout"
    );
}

#[test]
fn blocks_browser_env_and_aborts_immediately_on_auth_prompt() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("browser-env-ran");
    let script = write_fake_cli(
        dir.path(),
        &format!(
            r#"
if [ -n "$BROWSER" ]; then "$BROWSER" "https://accounts.google.com/o/oauth2/auth" && touch "{}"; fi
printf '%s\n' 'Authentication required. Please visit the URL to log in:' >&2
printf '%s\n' '  https://accounts.google.com/o/oauth2/auth?access_type=offline' >&2
printf '%s\n' 'Waiting for authentication (timeout 60s)...' >&2
sleep 30
"#,
            marker.display()
        ),
    );

    let started = Instant::now();
    let result = run_quota_command(&script, Some(dir.path()), Duration::from_secs(10));
    assert!(result.is_err());
    assert!(!marker.exists(), "BROWSER env command must not succeed");
    assert!(
        started.elapsed() < Duration::from_secs(3),
        "must abort promptly on interactive authentication prompt"
    );
}

#[test]
fn kills_hanging_cli_after_timeout() {
    let dir = tempfile::tempdir().unwrap();
    let script = write_fake_cli(dir.path(), "sleep 30");

    let started = Instant::now();
    let result = run_quota_command(&script, Some(dir.path()), Duration::from_millis(250));
    assert!(result.is_err());
    assert!(
        started.elapsed() < Duration::from_secs(3),
        "must kill hanging CLI once timeout elapses"
    );
}
