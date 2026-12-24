use super::accounts::{AntigravityAccount, AntigravitySwitchResult};
use crate::Result;
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;

#[cfg(target_os = "macos")]
use super::accounts::AntigravityAccounts;

pub fn list_antigravity_accounts(home: &Path) -> Result<Vec<AntigravityAccount>> {
    with_accounts(home, |accounts| accounts.list())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityAccountOverview {
    pub accounts: Vec<AntigravityAccount>,
    pub current_email: Option<String>,
}

pub fn get_antigravity_account_overview(home: &Path) -> Result<AntigravityAccountOverview> {
    let accounts = list_antigravity_accounts(home)?;
    #[cfg(target_os = "macos")]
    let current_email = macos::MacDesktop::local_email().unwrap_or_default();
    #[cfg(not(target_os = "macos"))]
    let current_email = None;
    Ok(AntigravityAccountOverview {
        accounts,
        current_email,
    })
}

pub fn remember_current_antigravity_account(home: &Path) -> Result<AntigravityAccount> {
    with_accounts(home, |accounts| accounts.remember_current())
}

pub fn authorize_antigravity_account(
    home: &Path,
    cancelled: &Mutex<bool>,
) -> Result<AntigravityAccount> {
    #[cfg(target_os = "macos")]
    {
        let session = super::enrollment::authorize(cancelled)?;
        let guard = cancelled.lock().unwrap();
        if *guard {
            return Err(super::enrollment::cancelled_error());
        }
        with_accounts(home, |accounts| accounts.remember_authorized(session))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (home, cancelled);
        Err(crate::AppError::new(
            "ANTIGRAVITY_AUTHORIZATION_UNSUPPORTED",
            "Antigravity browser sign-in is available on macOS.",
        ))
    }
}

pub fn switch_antigravity_account(home: &Path, id: &str) -> Result<AntigravitySwitchResult> {
    with_accounts(home, |accounts| accounts.switch(id))
}

pub fn delete_antigravity_account(home: &Path, id: &str) -> Result<AntigravityAccount> {
    with_accounts(home, |accounts| accounts.delete(id))
}

#[cfg(target_os = "macos")]
fn with_accounts<T>(
    home: &Path,
    action: impl FnOnce(&AntigravityAccounts<'_>) -> Result<T>,
) -> Result<T> {
    let desktop = macos::MacDesktop;
    action(&AntigravityAccounts::new(home, &desktop, &macos::MacVault))
}

#[cfg(not(target_os = "macos"))]
fn with_accounts<T>(
    _home: &Path,
    _action: impl FnOnce(&super::accounts::AntigravityAccounts<'_>) -> Result<T>,
) -> Result<T> {
    Err(crate::AppError::new(
        "ANTIGRAVITY_SWITCH_UNSUPPORTED",
        "Antigravity desktop account switching is available on macOS.",
    ))
}

#[cfg(target_os = "macos")]
mod macos {
    use super::super::accounts::{incomplete_session, DesktopApp, NativeSession, SessionVault};
    use crate::{AppError, Result};
    use objc2_app_kit::{NSRunningApplication, NSWorkspace};
    use objc2_foundation::NSString;
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };
    use serde::{Deserialize, Serialize};
    use std::io::Write;
    use std::process::{Command, Stdio};
    use std::thread;
    use std::time::{Duration, Instant};

    const BUNDLE_ID: &str = "com.google.antigravity";
    const VAULT_SERVICE: &str = "lam.antigravity.account";
    const SHARED_SERVICE: &str = "gemini";
    const SHARED_ACCOUNT: &str = "antigravity";

    pub(super) struct MacDesktop;

    impl MacDesktop {
        pub(super) fn local_email() -> Result<Option<String>> {
            read_shared_login()?
                .map(|login| {
                    NativeSession::from_shared(login).map(|session| session.email().to_owned())
                })
                .transpose()
        }
    }

    impl DesktopApp for MacDesktop {
        fn check_installed(&self) -> Result<()> {
            let bundle = NSString::from_str(BUNDLE_ID);
            if NSWorkspace::sharedWorkspace()
                .URLForApplicationWithBundleIdentifier(&bundle)
                .is_none()
            {
                return Err(AppError::new(
                    "ANTIGRAVITY_APP_NOT_FOUND",
                    "The Antigravity Agents App is not installed.",
                ));
            }
            Ok(())
        }

        fn capture(&self) -> Result<NativeSession> {
            NativeSession::from_shared(read_shared_login()?.ok_or_else(incomplete_session)?)
        }

        fn close(&self) -> Result<bool> {
            let bundle = NSString::from_str(BUNDLE_ID);
            let running = NSRunningApplication::runningApplicationsWithBundleIdentifier(&bundle);
            let pids: Vec<_> = running
                .iter()
                .filter_map(|app| {
                    let pid = app.processIdentifier();
                    if !process_exists(pid) {
                        return None;
                    }
                    app.terminate();
                    Some(pid)
                })
                .collect();
            wait_for_exit(&pids, Duration::from_secs(10))?;
            Ok(!pids.is_empty())
        }

        fn apply(&self, session: &NativeSession) -> Result<()> {
            let bundle = NSString::from_str(BUNDLE_ID);
            if NSRunningApplication::runningApplicationsWithBundleIdentifier(&bundle)
                .iter()
                .any(|app| process_exists(app.processIdentifier()))
            {
                return Err(quit_error());
            }
            if read_shared_login()?.as_deref() == Some(session.shared_login.as_str()) {
                return Ok(());
            }
            write_shared_login(&session.shared_login)
        }

        fn open(&self) -> Result<()> {
            let output = Command::new("/usr/bin/open")
                .args(["-b", BUNDLE_ID])
                .output();
            if output.is_ok_and(|output| output.status.success()) {
                return Ok(());
            }
            Err(AppError::new(
                "ANTIGRAVITY_APP_OPEN_FAILED",
                "Could not open the Antigravity Agents App.",
            ))
        }
    }

    fn process_exists(pid: libc::pid_t) -> bool {
        if pid <= 0 {
            return false;
        }
        // Signal 0 checks the live PID without relying on AppKit notification delivery.
        let status = unsafe { libc::kill(pid, 0) };
        status == 0 || std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH)
    }

    pub(super) fn wait_for_exit(pids: &[libc::pid_t], timeout: Duration) -> Result<()> {
        let deadline = Instant::now() + timeout;
        while pids.iter().copied().any(process_exists) {
            if Instant::now() >= deadline {
                return Err(quit_error());
            }
            thread::sleep(Duration::from_millis(50));
        }
        Ok(())
    }

    fn quit_error() -> AppError {
        AppError::new(
            "ANTIGRAVITY_APP_QUIT_FAILED",
            "Agents did not quit. Close the App before switching accounts.",
        )
    }

    pub(super) struct MacVault;

    #[derive(Serialize, Deserialize)]
    struct StoredSession<S> {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        auth_status: Option<S>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        oauth_topic: Option<S>,
        shared_login: S,
    }

    pub(super) fn decode_saved_session(bytes: &[u8]) -> Result<NativeSession> {
        let row: StoredSession<String> =
            serde_json::from_slice(bytes).map_err(|_| incomplete_session())?;
        match (row.auth_status, row.oauth_topic) {
            (Some(status), Some(topic)) => {
                NativeSession::from_records(status, topic, row.shared_login)
            }
            (None, None) => NativeSession::from_shared(row.shared_login),
            _ => Err(incomplete_session()),
        }
    }

    fn read_shared_login() -> Result<Option<String>> {
        let output = Command::new("/usr/bin/security")
            .args([
                "find-generic-password",
                "-s",
                SHARED_SERVICE,
                "-a",
                SHARED_ACCOUNT,
                "-w",
            ])
            .output()
            .map_err(|_| shared_keychain_error())?;
        match output.status.code() {
            Some(0) => String::from_utf8(output.stdout)
                .map(|value| Some(value.strip_suffix('\n').unwrap_or(&value).to_owned()))
                .map_err(|_| incomplete_session()),
            Some(44) => Ok(None),
            _ => Err(shared_keychain_error()),
        }
    }

    fn write_shared_login(value: &str) -> Result<()> {
        let mut child = Command::new("/usr/bin/security")
            .arg("-i")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| shared_keychain_error())?;
        let command = format!(
            "add-generic-password -U -s {SHARED_SERVICE} -a {SHARED_ACCOUNT} -X {}\n",
            hex::encode(value)
        );
        let written = child.stdin.take().unwrap().write_all(command.as_bytes());
        let status = child.wait().map_err(|_| shared_keychain_error())?;
        if written.is_err() || !status.success() || read_shared_login()?.as_deref() != Some(value) {
            return Err(shared_keychain_error());
        }
        Ok(())
    }

    fn shared_keychain_error() -> AppError {
        AppError::new(
            "ANTIGRAVITY_KEYCHAIN_FAILED",
            "Could not access the shared Antigravity login.",
        )
    }

    impl SessionVault for MacVault {
        fn load(&self, id: &str) -> Result<Option<NativeSession>> {
            read_keychain(VAULT_SERVICE, id)?
                .map(|bytes| decode_saved_session(&bytes))
                .transpose()
        }

        fn save(&self, id: &str, session: &NativeSession) -> Result<()> {
            let value = StoredSession {
                auth_status: None,
                oauth_topic: None,
                shared_login: &session.shared_login,
            };
            let bytes = serde_json::to_vec(&value).map_err(|_| incomplete_session())?;
            set_generic_password(VAULT_SERVICE, id, &bytes).map_err(keychain_error)
        }

        fn remove(&self, id: &str) -> Result<()> {
            match delete_generic_password(VAULT_SERVICE, id) {
                Ok(()) => Ok(()),
                Err(error) if error.code() == -25300 => Ok(()),
                Err(error) => Err(keychain_error(error)),
            }
        }
    }

    fn read_keychain(service: &str, account: &str) -> Result<Option<Vec<u8>>> {
        match get_generic_password(service, account) {
            Ok(value) => Ok(Some(value)),
            Err(error) if error.code() == -25300 => Ok(None),
            Err(error) => Err(keychain_error(error)),
        }
    }

    fn keychain_error(error: security_framework::base::Error) -> AppError {
        AppError::new(
            "ANTIGRAVITY_KEYCHAIN_FAILED",
            format!(
                "Could not access the Antigravity login in macOS Keychain ({}).",
                error.code()
            ),
        )
    }
}

#[cfg(test)]
#[path = "desktop_tests.rs"]
mod tests;
