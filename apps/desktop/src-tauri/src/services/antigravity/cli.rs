use super::{AntigravityQuotaBucket, AntigravityQuotaGroup, AntigravityQuotaResponse};
use serde::Deserialize;
use std::env;
use std::fs;
use std::io::{BufRead, BufReader, Read};
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

const QUOTA_TIMEOUT: Duration = Duration::from_secs(18);
const AUTH_REQUIRED_ERROR: &str = "Check that Antigravity CLI is installed and signed in.";

#[derive(Deserialize)]
struct PrintResponse {
    status: String,
    command: UsageCommand,
}

#[derive(Deserialize)]
struct UsageCommand {
    name: String,
    data: Usage,
}

#[derive(Deserialize)]
struct Usage {
    description: Option<String>,
    groups: Vec<UsageGroup>,
}

#[derive(Deserialize)]
struct UsageGroup {
    name: String,
    description: Option<String>,
    buckets: Vec<UsageBucket>,
}

#[derive(Deserialize)]
struct UsageBucket {
    id: Option<String>,
    name: String,
    description: Option<String>,
    window: Option<String>,
    remaining_fraction: Option<f64>,
    reset_time: Option<String>,
    disabled: Option<bool>,
}

pub(super) fn binary(home: Option<&Path>) -> PathBuf {
    home.map(|path| path.join(".local/bin/agy"))
        .into_iter()
        .chain(["/opt/homebrew/bin/agy", "/usr/local/bin/agy"].map(PathBuf::from))
        .find(|path| path.is_file())
        .unwrap_or_else(|| PathBuf::from("agy"))
}

pub(super) fn get_quota() -> Result<AntigravityQuotaResponse, &'static str> {
    let home = env::var_os("HOME").map(PathBuf::from);
    let cli = binary(home.as_deref());
    run_quota_command(&cli, home.as_deref(), QUOTA_TIMEOUT)
}

fn prepare_browser_block(dir: &Path, marker: &Path) -> Result<PathBuf, &'static str> {
    let script = format!("#!/bin/sh\n: > \"{}\"\nexit 1\n", marker.display());
    let mut primary = dir.join("open");
    for name in ["open", "xdg-open"] {
        let path = dir.join(name);
        fs::write(&path, &script).map_err(|_| AUTH_REQUIRED_ERROR)?;
        #[cfg(unix)]
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))
            .map_err(|_| AUTH_REQUIRED_ERROR)?;
        if name == "open" {
            primary = path;
        }
    }
    Ok(primary)
}

fn prepend_path(dir: &Path) -> Result<std::ffi::OsString, &'static str> {
    let existing = env::var_os("PATH").unwrap_or_default();
    env::join_paths(std::iter::once(dir.to_owned()).chain(env::split_paths(&existing)))
        .map_err(|_| AUTH_REQUIRED_ERROR)
}

fn looks_like_auth_prompt(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("authentication required")
        || lower.contains("waiting for authentication")
        || lower.contains("accounts.google.com/o/oauth2")
        || lower.contains("paste the authorization code")
}

fn run_quota_command(
    cli: &Path,
    home: Option<&Path>,
    timeout: Duration,
) -> Result<AntigravityQuotaResponse, &'static str> {
    let shim_dir = tempfile::Builder::new()
        .prefix("lamdock-agy-quota-")
        .tempdir()
        .map_err(|_| AUTH_REQUIRED_ERROR)?;
    let blocked_marker = shim_dir.path().join("browser-blocked");
    let browser_shim = prepare_browser_block(shim_dir.path(), &blocked_marker)?;
    let blocked_path = prepend_path(shim_dir.path())?;

    let mut command = Command::new(cli);
    if let Some(home) = home {
        command.current_dir(home);
    }
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .args([
            "-p",
            "/usage",
            "--output-format",
            "json",
            "--print-timeout",
            "15s",
        ])
        .env("AGY_CLI_DISABLE_AUTO_UPDATE", "true")
        .env("PATH", blocked_path)
        .env("BROWSER", &browser_shim)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "Install Antigravity CLI and sign in to read quota without the IDE.")?;

    let auth_prompted = Arc::new(AtomicBool::new(false));
    let mut stdout_pipe = child.stdout.take().ok_or(AUTH_REQUIRED_ERROR)?;
    let stderr_pipe = child.stderr.take().ok_or(AUTH_REQUIRED_ERROR)?;

    let stdout_flag = Arc::clone(&auth_prompted);
    let stdout_reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        let mut chunk = [0u8; 4096];
        while let Ok(read) = stdout_pipe.read(&mut chunk) {
            if read == 0 {
                break;
            }
            if looks_like_auth_prompt(&String::from_utf8_lossy(&chunk[..read])) {
                stdout_flag.store(true, Ordering::Relaxed);
            }
            bytes.extend_from_slice(&chunk[..read]);
        }
        bytes
    });

    let stderr_flag = Arc::clone(&auth_prompted);
    let stderr_reader = thread::spawn(move || {
        for line in BufReader::new(stderr_pipe).lines().map_while(Result::ok) {
            if looks_like_auth_prompt(&line) {
                stderr_flag.store(true, Ordering::Relaxed);
            }
        }
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        if auth_prompted.load(Ordering::Relaxed) || blocked_marker.exists() {
            terminate_process_group(&mut child);
            return Err(AUTH_REQUIRED_ERROR);
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    terminate_process_group(&mut child);
                    return Err(AUTH_REQUIRED_ERROR);
                }
                thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                terminate_process_group(&mut child);
                return Err(AUTH_REQUIRED_ERROR);
            }
        }
    };

    let stdout = stdout_reader.join().unwrap_or_default();
    let _ = stderr_reader.join();

    if auth_prompted.load(Ordering::Relaxed) || blocked_marker.exists() || !status.success() {
        return Err(AUTH_REQUIRED_ERROR);
    }
    parse_quota(&stdout).ok_or("Antigravity CLI did not return quota data. Check its sign-in.")
}

fn terminate_process_group(child: &mut Child) {
    #[cfg(unix)]
    {
        let pgid = child.id() as libc::pid_t;
        if pgid > 0 {
            unsafe {
                libc::kill(-pgid, libc::SIGKILL);
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn parse_quota(output: &[u8]) -> Option<AntigravityQuotaResponse> {
    let result: PrintResponse = serde_json::from_slice(output).ok()?;
    if result.status != "SUCCESS" || result.command.name != "usage" {
        return None;
    }
    let usage = result.command.data;
    let groups: Vec<_> = usage.groups.into_iter().filter_map(project_group).collect();
    if groups.is_empty() {
        return None;
    }
    Some(AntigravityQuotaResponse {
        ok: true,
        models: Vec::new(),
        description: usage.description,
        groups,
        error: None,
    })
}

fn project_group(group: UsageGroup) -> Option<AntigravityQuotaGroup> {
    if group.name.is_empty() || group.buckets.is_empty() {
        return None;
    }
    Some(AntigravityQuotaGroup {
        display_name: group.name,
        description: group.description,
        buckets: group.buckets.into_iter().map(project_bucket).collect(),
    })
}

fn project_bucket(bucket: UsageBucket) -> AntigravityQuotaBucket {
    AntigravityQuotaBucket {
        bucket_id: bucket.id,
        display_name: bucket.name,
        description: bucket.description,
        window: bucket.window,
        remaining_fraction: bucket.remaining_fraction,
        reset_time: bucket.reset_time,
        disabled: bucket.disabled,
    }
}

#[cfg(test)]
#[path = "cli_tests.rs"]
mod tests;
