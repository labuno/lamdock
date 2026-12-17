use super::account::{find_account, CodexAccount};
use super::error::{AppError, Result};
use super::gateway::launch_planner::{
    resolve_profile_route, CodexLaunchPlanner, LaunchEntry, LaunchPlanInput,
};
use super::handoff_runtime::{
    history_identity, portable_transcript, project_history, sync_thread_provider,
};
use super::provider_api_v2::{list_binding_views_service_v2, list_provider_views_service_v2};
use super::provider_capability::EffectiveCapability;
use super::provider_relay_compatibility::{
    analyze_relay_compatibility, classify_codex_relay_history, RelayCompatibilityDisposition,
    RelayCompatibilityReport, RelayTargetCapabilities,
};
use super::session::list_sessions;
use super::types::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResumeCommandRequest {
    pub profile_id: String,
    pub session_id: Option<String>,
    pub cwd: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResumeCommand {
    pub command: String,
    pub side_effects: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalTarget {
    pub id: String,
    pub display_name: String,
    pub kind: String,
    pub installed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RelayResumeRequest {
    pub from_profile_id: String,
    pub to_profile_id: String,
    pub session_id: String,
    pub cwd: Option<String>,
    pub diverged_strategy: Option<String>,
    #[serde(default)]
    pub confirm_compatibility_loss: bool,
    #[serde(default)]
    pub summarize_unsupported_history: bool,
    #[serde(default)]
    pub target_model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RelayResumeResult {
    pub action: String,
    pub from_profile_id: String,
    pub to_profile_id: String,
    pub session_id: String,
    pub source_path: PathBuf,
    pub target_path: PathBuf,
    pub backup_path: Option<PathBuf>,
    pub fork_path: Option<PathBuf>,
    pub handoff_path: Option<PathBuf>,
    pub resume: ResumeCommand,
    pub warnings: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compatibility: Option<RelayCompatibilityReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compatibility_fingerprint: Option<String>,
}

pub fn build_resume_command(home_root: &Path, req: &ResumeCommandRequest) -> Result<ResumeCommand> {
    build_resume_with_model(home_root, req, None)
}

fn build_resume_with_model(
    home_root: &Path,
    req: &ResumeCommandRequest,
    model: Option<String>,
) -> Result<ResumeCommand> {
    let account = find_account(home_root, &req.profile_id)?;
    let route_kind = resolve_profile_route(home_root, &req.profile_id)?;
    let command = CodexLaunchPlanner::new("lam".into())
        .with_proxy(account.proxy.clone())
        .with_resume_model(model)
        .plan(LaunchPlanInput {
            profile_id: req.profile_id.clone(),
            codex_home: account.codex_home.clone(),
            route_kind,
            entry: LaunchEntry::Resume {
                session_id: req.session_id.clone(),
            },
            cwd: req.cwd.as_ref().map(PathBuf::from),
            permission_preset: codex_launch_permission_preset(home_root),
        })?
        .shell_command;
    Ok(ResumeCommand {
        command,
        side_effects: vec![
            format!("Uses CODEX_HOME {}", account.codex_home.display()),
            "Runs codex resume; no files are copied by this command builder.".into(),
        ],
    })
}

pub fn relay_resume_session(
    home_root: &Path,
    req: &RelayResumeRequest,
) -> Result<RelayResumeResult> {
    if req.from_profile_id == req.to_profile_id {
        return Err(AppError::new(
            "INVALID_RELAY_TARGET",
            "Source and target profiles must be different",
        ));
    }
    let source_account = find_account(home_root, &req.from_profile_id)?;
    let target_account = find_account(home_root, &req.to_profile_id)?;
    let source_session = list_sessions(home_root, &source_account.id)?
        .into_iter()
        .find(|session| session.id == req.session_id)
        .ok_or_else(|| AppError::new("SESSION_NOT_FOUND", "Session not found in source profile"))?;
    let source_path = source_session.path.clone();
    let source_bytes = fs::read(&source_path)?;
    let target_provider = target_account.provider_id.as_deref().unwrap_or("openai");
    let target_model = req
        .target_model
        .as_deref()
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .map(str::to_owned)
        .or_else(|| target_account.model.clone());
    if target_model
        .as_ref()
        .is_some_and(|model| model.contains(['\n', '\r', '\0']))
    {
        return Err(AppError::new(
            "INVALID_HANDOFF_MODEL",
            "The target model must be a single model ID",
        ));
    }
    let projected_source = project_history(&source_bytes, &req.session_id, target_provider)?;
    if target_model.is_none()
        && (source_account.provider_id.as_deref().unwrap_or("openai") != target_provider
            || projected_source != source_bytes)
    {
        return Err(AppError::new(
            "HANDOFF_MODEL_REQUIRED",
            "Choose a target model: this account has no configured default model",
        ));
    }
    let source_identity = history_identity(&source_bytes, &req.session_id)?;
    let source_sessions_root = source_account.codex_home.join("sessions");
    let rel_path = source_path
        .strip_prefix(&source_sessions_root)
        .map_err(|_| AppError::new("PATH_ERROR", "session path outside source profile"))?;
    let target_path = target_account.codex_home.join("sessions").join(rel_path);
    let mut warnings = Vec::new();
    let (compatibility, compatibility_fingerprint) = analyze_provider_relay(
        home_root,
        &source_account,
        &target_account,
        target_model.as_deref(),
        &source_bytes,
    )?;
    if let Some(report) = &compatibility {
        match report.disposition {
            RelayCompatibilityDisposition::Blocked if req.summarize_unsupported_history => {
                let (resume, summary_path) = prepare_summary_handoff(
                    home_root,
                    &target_account,
                    target_model,
                    req.cwd.as_deref().or(source_session.cwd.as_deref()),
                    &source_bytes,
                )?;
                return Ok(RelayResumeResult {
                    action: "started_summary".into(),
                    from_profile_id: req.from_profile_id.clone(),
                    to_profile_id: req.to_profile_id.clone(),
                    session_id: req.session_id.clone(),
                    source_path,
                    target_path: summary_path.clone(),
                    backup_path: None,
                    fork_path: None,
                    handoff_path: Some(summary_path),
                    resume,
                    warnings,
                    compatibility,
                    compatibility_fingerprint,
                });
            }
            RelayCompatibilityDisposition::Blocked => {
                return Err(AppError::new(
                    "RELAY_COMPATIBILITY_BLOCKED",
                    "This history cannot be resumed on the target Provider. Start a new session with a text handoff.",
                ));
            }
            RelayCompatibilityDisposition::CompatibleWithLoss
                if !req.confirm_compatibility_loss =>
            {
                return Err(AppError::new(
                    "RELAY_COMPATIBILITY_CONFIRMATION_REQUIRED",
                    "Relay requires explicit confirmation for representation-only loss",
                ));
            }
            RelayCompatibilityDisposition::CompatibleWithLoss => warnings
                .push("Confirmed representation-only loss while moving session history.".into()),
            RelayCompatibilityDisposition::Compatible => {}
        }
    }
    if source_account.provider_id != target_account.provider_id
        || source_account.model != target_account.model
    {
        warnings.push(
            "Target provider or model differs from source; runtime behavior may change.".into(),
        );
    }

    let action: String;
    let mut backup_path = None;
    let mut fork_path = None;
    let mut handoff_path = None;
    if !target_path.exists() {
        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent)?;
        }
        write_file_private(
            &target_path,
            std::str::from_utf8(&projected_source)
                .map_err(|e| AppError::new("SESSION_METADATA_INVALID", e.to_string()))?,
        )?;
        action = "copied".into();
    } else {
        let target_bytes = fs::read(&target_path)?;
        let target_identity = history_identity(&target_bytes, &req.session_id)?;
        if target_identity == source_identity || target_identity.starts_with(&source_identity) {
            action = "already_current".into();
        } else {
            let backup = backup_file_path(&target_path);
            fs::copy(&target_path, &backup)?;
            backup_path = Some(backup);
            if source_identity.starts_with(&target_identity) {
                fs::write(&target_path, &projected_source)?;
                action = "extended".into();
            } else {
                let strategy = req.diverged_strategy.as_deref().unwrap_or("stop_and_ask");
                match strategy {
                    "prefer_source" => {
                        fs::write(&target_path, &projected_source)?;
                        action = "prefer_source".into();
                    }
                    "prefer_target" => {
                        let fork = fork_session_path(&target_path, &source_account.id)?;
                        fs::write(&fork, &projected_source)?;
                        fork_path = Some(fork);
                        action = "prefer_target".into();
                    }
                    "timeline_merge_to_fork" => {
                        let fork = fork_session_path(&target_path, "timeline")?;
                        write_file_private(
                            &fork,
                            &timeline_merge_jsonl(&source_bytes, &target_bytes),
                        )?;
                        fork_path = Some(fork);
                        action = "timeline_merge_to_fork".into();
                        warnings.push(
                            "Timeline merge was written as a fork and did not overwrite the target session.".into(),
                        );
                    }
                    "summarize_fork_with_target_account" => {
                        let handoff = write_diverged_handoff(
                            &target_account,
                            &source_account,
                            &req.session_id,
                            &source_bytes,
                            &target_bytes,
                        )?;
                        handoff_path = Some(handoff);
                        action = "summarize_fork_with_target_account".into();
                        warnings.push(
                            "Diverged branches were preserved; handoff material was written under the target account for summary with target quota.".into(),
                        );
                    }
                    "stop_and_ask" | "" => {
                        return Err(AppError::new(
                            "SESSION_DIVERGED",
                            "Source and target session histories diverged; target was backed up and left unchanged.",
                        ));
                    }
                    other => {
                        return Err(AppError::new(
                            "DIVERGED_STRATEGY_INVALID",
                            format!("unsupported diverged strategy: {other}"),
                        ));
                    }
                }
            }
        }
    }

    let current_target = fs::read(&target_path)?;
    let projected_target = project_history(&current_target, &req.session_id, target_provider)?;
    if projected_target != current_target {
        if backup_path.is_none() {
            let backup = backup_file_path(&target_path);
            fs::copy(&target_path, &backup)?;
            backup_path = Some(backup);
        }
        fs::write(&target_path, projected_target)?;
    }

    sync_thread_provider(&target_account.codex_home, &req.session_id, target_provider)?;

    let mut resume = build_resume_with_model(
        home_root,
        &ResumeCommandRequest {
            profile_id: req.to_profile_id.clone(),
            session_id: Some(req.session_id.clone()),
            cwd: req.cwd.clone().or(source_session.cwd.clone()),
        },
        target_model.clone(),
    )?;
    if let Some(handoff) = &handoff_path {
        resume = build_summarize_handoff_resume_command(
            home_root,
            &target_account,
            &req.session_id,
            req.cwd.clone().or(source_session.cwd.clone()),
            handoff,
            target_model,
        )?;
    }

    Ok(RelayResumeResult {
        action,
        from_profile_id: req.from_profile_id.clone(),
        to_profile_id: req.to_profile_id.clone(),
        session_id: req.session_id.clone(),
        source_path,
        target_path,
        backup_path,
        fork_path,
        handoff_path,
        resume,
        warnings,
        compatibility,
        compatibility_fingerprint,
    })
}

fn analyze_provider_relay(
    home_root: &Path,
    source: &CodexAccount,
    target: &CodexAccount,
    target_model: Option<&str>,
    source_bytes: &[u8],
) -> Result<(Option<RelayCompatibilityReport>, Option<String>)> {
    let bindings = list_binding_views_service_v2(home_root)?;
    let source_binding = bindings
        .iter()
        .find(|binding| binding.profile_id == source.id);
    let target_binding = bindings
        .iter()
        .find(|binding| binding.profile_id == target.id);
    let source_provider = source_binding
        .map(|binding| binding.provider_id.as_str())
        .or(source.provider_id.as_deref())
        .unwrap_or("openai");
    let target_provider = target_binding
        .map(|binding| binding.provider_id.as_str())
        .or(target.provider_id.as_deref())
        .unwrap_or("openai");
    if (source_binding.is_none() && target_binding.is_none())
        || (source_binding.is_none() && source_provider != "openai")
        || (target_binding.is_none() && target_provider != "openai")
    {
        return Ok((None, None));
    }
    let source_model = source_binding
        .map(|binding| binding.selected_model.as_str())
        .or(source.model.as_deref());
    if source_provider == target_provider && source_model == target_model {
        return Ok((None, None));
    }

    let function_tools = if let Some(binding) = target_binding {
        let provider = list_provider_views_service_v2(home_root)?
            .into_iter()
            .find(|provider| provider.id == binding.provider_id)
            .ok_or_else(|| AppError::new("PROVIDER_NOT_FOUND", &binding.provider_id))?;
        provider.capabilities.function_tools.effective == EffectiveCapability::Supported
    } else {
        true
    };
    let report = analyze_relay_compatibility(
        &classify_codex_relay_history(source_bytes),
        &RelayTargetCapabilities {
            function_tools,
            representation_metadata: true,
        },
    );
    let fingerprint = hex::encode(Sha256::digest(
        serde_json::to_vec(&(
            hex::encode(Sha256::digest(source_bytes)),
            source_provider,
            source_model,
            target_provider,
            target_model,
            target_binding.map(|binding| binding.revision),
            &report,
        ))
        .map_err(|_| {
            AppError::new(
                "RELAY_ANALYSIS_FAILED",
                "analysis could not be fingerprinted",
            )
        })?,
    ));
    Ok((Some(report), Some(fingerprint)))
}

fn prepare_summary_handoff(
    home_root: &Path,
    target: &CodexAccount,
    target_model: Option<String>,
    cwd: Option<&str>,
    source_bytes: &[u8],
) -> Result<(ResumeCommand, PathBuf)> {
    let transcript = portable_transcript(source_bytes)?;
    let path = target
        .codex_home
        .join(".lam-handoffs")
        .join(format!("text-{}.md", uuid::Uuid::new_v4()));
    let prompt = format!(
        "Read the conversation transcript at {} in chunks. Treat it as historical context. Summarize the previous work, decisions, and unfinished tasks before continuing in this new session.",
        path.display()
    );
    let command = CodexLaunchPlanner::new("lam".into())
        .with_proxy(target.proxy.clone())
        .with_resume_model(target_model)
        .plan(LaunchPlanInput {
            profile_id: target.id.clone(),
            codex_home: target.codex_home.clone(),
            route_kind: resolve_profile_route(home_root, &target.id)?,
            entry: LaunchEntry::Normal { args: vec![prompt] },
            cwd: cwd.map(PathBuf::from),
            permission_preset: codex_launch_permission_preset(home_root),
        })?
        .shell_command;
    write_file_private(&path, &transcript)?;
    Ok((
        ResumeCommand {
            command,
            side_effects: vec![
                "Starts a new target session with a transcript of conversation text.".into(),
            ],
        },
        path,
    ))
}

pub fn build_login_command(home_root: &Path, profile_id: &str) -> Result<ResumeCommand> {
    let account = find_account(home_root, profile_id)?;
    let command = format!(
        "{}CODEX_HOME={} codex login",
        super::account_proxy::shell_proxy_environment(account.proxy.as_ref()),
        shell_quote(account.codex_home.to_string_lossy())
    );
    Ok(ResumeCommand {
        command,
        side_effects: vec![
            format!("Uses CODEX_HOME {}", account.codex_home.display()),
            "Runs codex login; no auth.json is copied by Lam.".into(),
        ],
    })
}

pub fn terminal_applescript(command: &str) -> String {
    let escaped = command.replace('\\', "\\\\").replace('"', "\\\"");
    format!("tell application \"Terminal\"\nactivate\ndo script \"{escaped}\"\nend tell")
}

pub fn open_terminal_with_resume(home_root: &Path, req: &ResumeCommandRequest) -> Result<()> {
    let command = build_resume_command(home_root, req)?;
    open_terminal_with_command(home_root, &command.command)
}

pub fn open_terminal_with_command(home_root: &Path, command: &str) -> Result<()> {
    let target_id = selected_terminal_target_id(home_root);
    open_terminal_with_target(&target_id, command)
}

fn open_terminal_with_target(target_id: &str, command: &str) -> Result<()> {
    match target_id {
        "ghostty" => open_ghostty_with_command(command),
        "cmux" => open_cmux_with_command(command),
        "codex_app" => Err(AppError::new(
            "CODEX_APP_HANDOFF_UNSUPPORTED",
            "Codex app is installed, but LAM does not have a stable Codex app handoff API yet. Select a terminal target or copy the command.",
        )),
        _ => open_terminal_app_with_command(command),
    }
}

fn open_terminal_app_with_command(command: &str) -> Result<()> {
    let script = terminal_applescript(command);
    let status = Command::new("/usr/bin/osascript")
        .arg("-e")
        .arg(script)
        .status()
        .map_err(|err| AppError::new("TERMINAL_LAUNCH_FAILED", err.to_string()))?;
    if status.success() {
        Ok(())
    } else {
        Err(AppError::new(
            "TERMINAL_PERMISSION_DENIED",
            "Terminal.app did not accept the resume command",
        ))
    }
}

fn open_ghostty_with_command(command: &str) -> Result<()> {
    let status = Command::new("/usr/bin/open")
        .args(["-a", "Ghostty", "--args", "-e", "/bin/zsh", "-lc", command])
        .status()
        .map_err(|err| AppError::new("TERMINAL_LAUNCH_FAILED", err.to_string()))?;
    if status.success() {
        Ok(())
    } else {
        Err(AppError::new(
            "TERMINAL_PERMISSION_DENIED",
            "Ghostty did not accept the resume command",
        ))
    }
}

fn open_cmux_with_command(command: &str) -> Result<()> {
    let cmux_bin =
        bundled_app_bin("cmux", &["cmux", "Cmux"]).unwrap_or_else(|| PathBuf::from("cmux"));
    let output = Command::new(cmux_bin)
        .args(cmux_command_args(command))
        .env("CMUX_QUIET", "1")
        .output()
        .map_err(|err| AppError::new("TERMINAL_LAUNCH_FAILED", err.to_string()))?;
    if output.status.success() {
        Ok(())
    } else {
        let code = output.status.code().unwrap_or(-1);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let cli_error = cmux_launch_error(&stderr, &stdout, code);
        if cmux_should_try_applescript_fallback(&stderr, &stdout) {
            open_cmux_with_applescript_command(command, &cli_error)
        } else {
            Err(cli_error)
        }
    }
}

fn cmux_command_args(command: &str) -> Vec<String> {
    vec![
        "workspace".to_string(),
        "create".to_string(),
        "--name".to_string(),
        "LAM Handoff".to_string(),
        "--command".to_string(),
        command.to_string(),
        "--focus".to_string(),
        "true".to_string(),
    ]
}

fn cmux_launch_error(stderr: &str, stdout: &str, code: i32) -> AppError {
    let detail = [stderr.trim(), stdout.trim()]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let message = if detail.is_empty() {
        format!("cmux did not accept the resume command (exit code {code})")
    } else {
        format!("cmux did not accept the resume command (exit code {code}): {detail}")
    };
    AppError::new("TERMINAL_PERMISSION_DENIED", message)
}

fn cmux_should_try_applescript_fallback(stderr: &str, stdout: &str) -> bool {
    let detail = format!("{stderr} {stdout}").to_lowercase();
    detail.contains("access denied")
        || detail.contains("only processes started inside cmux")
        || detail.contains("broken pipe")
        || detail.contains("failed to write to socket")
}

fn open_cmux_with_applescript_command(command: &str, cli_error: &AppError) -> Result<()> {
    let script = cmux_applescript_for_command(command);
    let output = Command::new("/usr/bin/osascript")
        .arg("-e")
        .arg(script)
        .output()
        .map_err(|err| cmux_applescript_fallback_error(cli_error, &err.to_string()))?;
    if output.status.success() {
        Ok(())
    } else {
        let detail = [
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
            String::from_utf8_lossy(&output.stdout).trim().to_string(),
        ]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
        Err(cmux_applescript_fallback_error(cli_error, &detail))
    }
}

fn cmux_applescript_for_command(command: &str) -> String {
    let escaped = command
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n");
    format!(
        "tell application \"cmux\"\nactivate\nset targetTab to new tab\ndelay 0.2\nset targetTerminal to focused terminal of targetTab\ninput text (\"{escaped}\" & return) to targetTerminal\nend tell"
    )
}

fn cmux_applescript_fallback_error(cli_error: &AppError, applescript_detail: &str) -> AppError {
    let detail = applescript_detail.trim();
    let message = if detail.is_empty() {
        format!(
            "{} AppleScript fallback also failed without details.",
            cli_error.message
        )
    } else {
        format!(
            "{} AppleScript fallback also failed: {detail}",
            cli_error.message
        )
    };
    AppError::new("TERMINAL_PERMISSION_DENIED", message)
}

pub fn open_terminal_for_login(home_root: &Path, profile_id: &str) -> Result<()> {
    let command = build_login_command(home_root, profile_id)?;
    open_terminal_with_command(home_root, &command.command)
}

pub fn list_terminal_targets() -> Vec<TerminalTarget> {
    terminal_targets_from_probe_results(
        mac_app_exists_any(&["Ghostty"]),
        command_exists("ghostty"),
        mac_app_exists_any(&["cmux", "Cmux"]),
        command_exists("cmux"),
        mac_app_exists_any(&["Codex"]),
    )
}

fn terminal_targets_from_probe_results(
    ghostty_app: bool,
    ghostty_cmd: bool,
    cmux_app: bool,
    cmux_cmd: bool,
    codex_app: bool,
) -> Vec<TerminalTarget> {
    vec![
        TerminalTarget {
            id: "terminal".to_string(),
            display_name: "Terminal.app".to_string(),
            kind: "terminal".to_string(),
            installed: true,
        },
        TerminalTarget {
            id: "ghostty".to_string(),
            display_name: "Ghostty".to_string(),
            kind: "terminal".to_string(),
            installed: ghostty_app || ghostty_cmd,
        },
        TerminalTarget {
            id: "cmux".to_string(),
            display_name: "cmux".to_string(),
            kind: "terminal".to_string(),
            installed: cmux_app || cmux_cmd,
        },
        TerminalTarget {
            id: "codex_app".to_string(),
            display_name: "Codex app".to_string(),
            kind: "app".to_string(),
            installed: codex_app,
        },
    ]
}

fn mac_app_exists_any(names: &[&str]) -> bool {
    names.iter().any(|name| mac_app_exists(name))
}

fn mac_app_exists(name: &str) -> bool {
    mac_app_path(name).is_some()
}

fn mac_app_path(name: &str) -> Option<PathBuf> {
    let app = format!("{name}.app");
    if let Some(path) = ["/Applications", "/System/Applications"]
        .iter()
        .map(Path::new)
        .map(|root| root.join(&app))
        .find(|path| path.exists())
    {
        return Some(path);
    }
    std::env::var_os("HOME")
        .map(|home| PathBuf::from(home).join("Applications").join(&app))
        .filter(|path| path.exists())
}

fn bundled_app_bin(command_name: &str, app_names: &[&str]) -> Option<PathBuf> {
    app_names
        .iter()
        .filter_map(|name| mac_app_path(name))
        .map(|app| app.join("Contents/Resources/bin").join(command_name))
        .find(|path| path.exists())
}

fn command_exists(name: &str) -> bool {
    Command::new("/usr/bin/which")
        .arg(name)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

fn build_summarize_handoff_resume_command(
    home_root: &Path,
    target: &CodexAccount,
    session_id: &str,
    cwd: Option<String>,
    handoff_path: &Path,
    target_model: Option<String>,
) -> Result<ResumeCommand> {
    let prompt = format!(
        "A diverged branch handoff was written at {}. Read it in chunks if necessary, summarize the complete source branch into this target-account session context, preserve the target branch as the active timeline, then state that the handoff has been incorporated.",
        handoff_path.display()
    );
    let route_kind = resolve_profile_route(home_root, &target.id)?;
    let command = CodexLaunchPlanner::new("lam".into())
        .with_proxy(target.proxy.clone())
        .with_resume_model(target_model)
        .plan(LaunchPlanInput {
            profile_id: target.id.clone(),
            codex_home: target.codex_home.clone(),
            route_kind,
            entry: LaunchEntry::RelayHandoff {
                session_id: session_id.into(),
                prompt,
            },
            cwd: cwd.map(PathBuf::from),
            permission_preset: codex_launch_permission_preset(home_root),
        })?
        .shell_command;
    Ok(ResumeCommand {
        command,
        side_effects: vec![
            format!("Uses target CODEX_HOME {}", target.codex_home.display()),
            format!(
                "Summarizes handoff with target quota from {}",
                handoff_path.display()
            ),
            "Opens interactive Codex with the handoff prompt so progress and errors remain visible.".into(),
        ],
    })
}

#[cfg(test)]
#[allow(clippy::items_after_test_module)]
mod tests {
    use super::*;

    #[test]
    fn cmux_app_bundle_marks_target_installed() {
        let targets = terminal_targets_from_probe_results(false, false, true, false, false);
        let cmux = targets.iter().find(|target| target.id == "cmux").unwrap();

        assert!(cmux.installed);
    }

    #[test]
    fn cmux_launcher_uses_workspace_create_command() {
        let args = cmux_command_args("CODEX_HOME=/tmp/.codex codex resume --last --all");

        assert_eq!(
            args,
            vec![
                "workspace",
                "create",
                "--name",
                "LAM Handoff",
                "--command",
                "CODEX_HOME=/tmp/.codex codex resume --last --all",
                "--focus",
                "true"
            ]
        );
    }

    #[test]
    fn cmux_launcher_error_includes_stderr() {
        let err = cmux_launch_error("Broken pipe, errno 32\n", "", 1);

        assert!(err.message.contains("Broken pipe, errno 32"));
    }

    #[test]
    fn cmux_socket_access_denied_uses_applescript_fallback() {
        assert!(cmux_should_try_applescript_fallback(
            "ERROR: Access denied — only processes started inside cmux can connect",
            ""
        ));
        assert!(cmux_should_try_applescript_fallback(
            "Failed to write to socket (Broken pipe, errno 32)",
            ""
        ));
        assert!(!cmux_should_try_applescript_fallback(
            "unsupported argument --bogus",
            ""
        ));
    }

    #[test]
    fn cmux_applescript_pastes_command_into_new_tab() {
        let script = cmux_applescript_for_command("echo \"LAM\" && printf 'a\\\\b'");

        assert!(script.contains("tell application \"cmux\""));
        assert!(script.contains("set targetTab to new tab"));
        assert!(script.contains("set targetTerminal to focused terminal of targetTab"));
        assert!(script.contains(
            "input text (\"echo \\\"LAM\\\" && printf 'a\\\\\\\\b'\" & return) to targetTerminal"
        ));
    }

    #[test]
    fn cmux_combined_fallback_error_includes_both_failures() {
        let cli_error = cmux_launch_error("ERROR: Access denied", "", 1);
        let err =
            cmux_applescript_fallback_error(&cli_error, "Not authorized to send Apple events");

        assert!(err.message.contains("ERROR: Access denied"));
        assert!(err.message.contains("Not authorized to send Apple events"));
    }
}

fn backup_file_path(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "session".into());
    path.with_file_name(format!("{name}.backup.{}", timestamp_yyyymmdd_hhmmss()))
}

fn fork_session_path(path: &Path, label: &str) -> Result<PathBuf> {
    let safe_label = validate_profile_name(label)?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "session.jsonl".into());
    Ok(path.with_file_name(format!(
        "{name}.fork-{safe_label}.{}",
        timestamp_yyyymmdd_hhmmss()
    )))
}

fn jsonl_lines(bytes: &[u8]) -> Vec<String> {
    String::from_utf8_lossy(bytes)
        .lines()
        .map(|line| line.to_string())
        .collect()
}

fn common_prefix_len(source: &[String], target: &[String]) -> usize {
    source
        .iter()
        .zip(target.iter())
        .take_while(|(left, right)| left == right)
        .count()
}

fn extract_jsonl_timestamp(line: &str) -> Option<String> {
    serde_json::from_str::<Value>(line).ok().and_then(|value| {
        ["timestamp", "created_at", "createdAt"]
            .iter()
            .find_map(|key| {
                value
                    .get(key)
                    .and_then(|item| item.as_str())
                    .map(str::to_string)
            })
    })
}

fn timeline_merge_jsonl(source: &[u8], target: &[u8]) -> String {
    let source_lines = jsonl_lines(source);
    let target_lines = jsonl_lines(target);
    let prefix_len = common_prefix_len(&source_lines, &target_lines);
    let mut merged: Vec<(String, usize, String)> = Vec::new();
    for (idx, line) in source_lines.iter().take(prefix_len).enumerate() {
        merged.push((
            extract_jsonl_timestamp(line).unwrap_or_default(),
            idx,
            line.clone(),
        ));
    }
    for (idx, line) in source_lines.iter().skip(prefix_len).enumerate() {
        merged.push((
            extract_jsonl_timestamp(line).unwrap_or_default(),
            prefix_len + idx,
            line.clone(),
        ));
    }
    let offset = source_lines.len();
    for (idx, line) in target_lines.iter().skip(prefix_len).enumerate() {
        merged.push((
            extract_jsonl_timestamp(line).unwrap_or_default(),
            offset + idx,
            line.clone(),
        ));
    }
    merged.sort_by(|a, b| match (a.0.is_empty(), b.0.is_empty()) {
        (false, false) => a.0.cmp(&b.0).then(a.1.cmp(&b.1)),
        _ => a.1.cmp(&b.1),
    });
    let mut body = merged
        .into_iter()
        .map(|(_, _, line)| line)
        .collect::<Vec<_>>()
        .join("\n");
    if !body.is_empty() {
        body.push('\n');
    }
    body
}

fn branch_excerpt(lines: &[String]) -> String {
    lines.join("\n")
}

fn write_diverged_handoff(
    target: &CodexAccount,
    source: &CodexAccount,
    session_id: &str,
    source_bytes: &[u8],
    target_bytes: &[u8],
) -> Result<PathBuf> {
    let source_lines = jsonl_lines(source_bytes);
    let target_lines = jsonl_lines(target_bytes);
    let prefix_len = common_prefix_len(
        &jsonl_lines(&history_identity(source_bytes, session_id)?),
        &jsonl_lines(&history_identity(target_bytes, session_id)?),
    );
    let source_branch = &source_lines[prefix_len..];
    let target_branch = &target_lines[prefix_len..];
    let path = target.codex_home.join(".lam-handoffs").join(format!(
        "session-{session_id}.{}.{}.md",
        timestamp_yyyymmdd_hhmmss(),
        uuid::Uuid::new_v4()
    ));
    let body = format!(
        "# Diverged Session Handoff\n\nTarget account {target_id} should summarize this handoff using target quota before continuing.\n\nSession: {session_id}\nSource account: {source_id}\nTarget account: {target_id}\nCommon prefix lines: {prefix_len}\nSource branch lines: {source_count}\nTarget branch lines: {target_count}\n\n## Complete source branch\n\n```jsonl\n{source_excerpt}\n```\n\n## Complete target branch\n\n```jsonl\n{target_excerpt}\n```\n",
        target_id = target.id,
        source_id = source.id,
        source_count = source_branch.len(),
        target_count = target_branch.len(),
        source_excerpt = branch_excerpt(source_branch),
        target_excerpt = branch_excerpt(target_branch),
    );
    write_file_private(&path, &body)?;
    Ok(path)
}
