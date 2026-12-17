use super::{AntigravityQuotaBucket, AntigravityQuotaGroup, AntigravityQuotaResponse};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::Command;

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

fn command(home: Option<&Path>) -> Command {
    let mut command = Command::new(binary(home));
    if let Some(home) = home {
        command.current_dir(home);
    }
    command
}

pub(super) fn get_quota() -> Result<AntigravityQuotaResponse, &'static str> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let output = command(home.as_deref())
        .args([
            "-p",
            "/usage",
            "--output-format",
            "json",
            "--print-timeout",
            "15s",
        ])
        .env("AGY_CLI_DISABLE_AUTO_UPDATE", "true")
        .output()
        .map_err(|_| "Install Antigravity CLI and sign in to read quota without the IDE.")?;
    if !output.status.success() {
        return Err("Check that Antigravity CLI is installed and signed in.");
    }
    parse_quota(&output.stdout)
        .ok_or("Antigravity CLI did not return quota data. Check its sign-in.")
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
