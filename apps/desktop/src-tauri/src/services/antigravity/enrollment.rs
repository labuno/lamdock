use super::accounts::NativeSession;
use crate::{AppError, Result};
use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use url::Url;

const TIMEOUT: Duration = Duration::from_secs(300);
const SANDBOX: &str =
    r#"(version 1) (allow default) (deny process-exec (literal "/usr/bin/security"))"#;
const BROWSER_SHIM: &str = r#"#!/bin/sh
umask 077
for arg do
  case "$arg" in
    https://*)
      printf '%s' "$arg" > "${HOME}/authorization-url.new" &&
        /bin/mv -f "${HOME}/authorization-url.new" "${HOME}/authorization-url"
      exit $?
      ;;
  esac
done
exit 1
"#;
const TOKEN: &str = ".gemini/antigravity-cli/antigravity-oauth-token";

pub(super) fn authorize(cancelled: &Mutex<bool>) -> Result<NativeSession> {
    let binary = resolve_binary()?;
    let workspace = tempfile::Builder::new()
        .prefix("lamdock-antigravity-")
        .tempdir()
        .map_err(|_| preparation_error())?;
    let home = workspace.path();
    configure_browser_shim(home)?;
    let mut command = Command::new("/usr/bin/sandbox-exec");
    command
        .args(["-p", SANDBOX])
        .arg(binary)
        .args(["acp", "--disable-telemetry", "--log-file"])
        .arg(home.join("acp.log"))
        .current_dir(home)
        .env("HOME", home)
        .env("PATH", isolated_path(home)?)
        .env("AGY_CLI_DISABLE_AUTO_UPDATE", "true");
    for key in [
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "GOOGLE_APPLICATION_CREDENTIALS",
        "AGY_ADC_AUTH",
        "SSH_CONNECTION",
        "SSH_CLIENT",
        "SSH_TTY",
        "BROWSER",
    ] {
        command.env_remove(key);
    }
    run_acp(command, home, cancelled, TIMEOUT, open_browser)
}

fn resolve_binary() -> Result<PathBuf> {
    let home = env::var_os("HOME").map(PathBuf::from);
    let binary = super::cli::binary(home.as_deref());
    if binary.is_absolute() {
        return Ok(binary);
    }
    env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|directory| directory.is_absolute())
        .map(|directory| directory.join(&binary))
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| {
            AppError::new(
                "ANTIGRAVITY_CLI_MISSING",
                "Install the official Antigravity CLI (agy) to sign in with Google.",
            )
        })
}

fn configure_browser_shim(home: &Path) -> Result<()> {
    let shim = home.join("open");
    fs::write(&shim, BROWSER_SHIM).map_err(|_| preparation_error())?;
    fs::set_permissions(&shim, fs::Permissions::from_mode(0o700)).map_err(|_| preparation_error())
}

fn isolated_path(home: &Path) -> Result<std::ffi::OsString> {
    let existing = env::var_os("PATH").unwrap_or_default();
    env::join_paths(std::iter::once(home.to_owned()).chain(env::split_paths(&existing)))
        .map_err(|_| preparation_error())
}

fn open_browser(url: &Url) -> Result<()> {
    Command::new("/usr/bin/open")
        .arg(url.as_str())
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|_| ())
        .ok_or_else(|| {
            AppError::new(
                "ANTIGRAVITY_BROWSER_FAILED",
                "Could not open the Google sign-in page.",
            )
        })
}

fn run_acp(
    mut command: Command,
    home: &Path,
    cancelled: &Mutex<bool>,
    timeout: Duration,
    mut browser: impl FnMut(&Url) -> Result<()>,
) -> Result<NativeSession> {
    check_cancelled(cancelled)?;
    let mut acp = AcpProcess::start(&mut command)?;
    acp.send(
        1,
        "initialize",
        json!({
            "protocolVersion": 1, "clientCapabilities": {},
            "clientInfo": {"name": "LamDock", "version": env!("CARGO_PKG_VERSION")}
        }),
    )?;
    let until = Instant::now() + timeout;
    let mut browser_opened = false;
    loop {
        check_cancelled(cancelled)?;
        if Instant::now() >= until {
            return Err(AppError::new(
                "ANTIGRAVITY_AUTHORIZATION_TIMEOUT",
                "Google sign-in timed out. Try again.",
            ));
        }
        let message = acp.receive()?;
        check_cancelled(cancelled)?;
        if !browser_opened {
            browser_opened = open_requested_browser(home, &mut browser)?;
        }
        check_cancelled(cancelled)?;
        if let Some(message) = message {
            match message.get("id").and_then(Value::as_u64) {
                Some(1) => acp.authenticate(&message)?,
                Some(2) if browser_opened && message.get("result").is_some() => {
                    let login = fs::read_to_string(home.join(TOKEN)).map_err(|_| flow_error())?;
                    return NativeSession::from_cli(login);
                }
                Some(2) => return Err(flow_error()),
                _ => {}
            }
        }
    }
}

fn open_requested_browser(
    home: &Path,
    browser: &mut impl FnMut(&Url) -> Result<()>,
) -> Result<bool> {
    let raw = match fs::read_to_string(home.join("authorization-url")) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err(flow_error()),
    };
    let url = Url::parse(&raw).map_err(|_| flow_error())?;
    if url.scheme() != "https" || url.host_str() != Some("accounts.google.com") {
        return Err(flow_error());
    }
    browser(&url)?;
    Ok(true)
}

struct AcpProcess {
    child: Child,
    input: ChildStdin,
    messages: mpsc::Receiver<String>,
}

impl AcpProcess {
    fn start(command: &mut Command) -> Result<Self> {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| preparation_error())?;
        let input = child.stdin.take().unwrap();
        let output = child.stdout.take().unwrap();
        let (send, messages) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(output)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            input,
            messages,
        })
    }

    fn send(&mut self, id: u32, method: &str, params: Value) -> Result<()> {
        writeln!(
            self.input,
            "{}",
            json!({"jsonrpc":"2.0", "id":id, "method":method, "params":params})
        )
        .map_err(|_| flow_error())
    }

    fn receive(&self) -> Result<Option<Value>> {
        match self.messages.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => Ok(serde_json::from_str(&line).ok()),
            Err(mpsc::RecvTimeoutError::Timeout) => Ok(None),
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(flow_error()),
        }
    }

    fn authenticate(&mut self, message: &Value) -> Result<()> {
        let supported = message
            .pointer("/result/authMethods")
            .and_then(Value::as_array)
            .is_some_and(|methods| {
                methods
                    .iter()
                    .any(|method| method["id"] == "oauth-personal")
            });
        if !supported {
            return Err(AppError::new(
                "ANTIGRAVITY_CLI_AUTH_UNAVAILABLE",
                "This Antigravity CLI does not offer Google sign-in through ACP. Update agy and try again.",
            ));
        }
        self.send(2, "authenticate", json!({"methodId":"oauth-personal"}))
    }
}

impl Drop for AcpProcess {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn check_cancelled(cancelled: &Mutex<bool>) -> Result<()> {
    if *cancelled.lock().unwrap() {
        Err(cancelled_error())
    } else {
        Ok(())
    }
}

pub(super) fn cancelled_error() -> AppError {
    AppError::new(
        "ANTIGRAVITY_AUTHORIZATION_CANCELLED",
        "Google sign-in was cancelled.",
    )
}

fn preparation_error() -> AppError {
    AppError::new(
        "ANTIGRAVITY_AUTHORIZATION_START_FAILED",
        "Could not start isolated Antigravity sign-in.",
    )
}

fn flow_error() -> AppError {
    AppError::new(
        "ANTIGRAVITY_AUTHORIZATION_FAILED",
        "Google sign-in did not complete. Try again.",
    )
}

#[cfg(test)]
#[path = "enrollment_tests.rs"]
mod tests;
