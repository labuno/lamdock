use crate::services::lam_paths::LamPaths;
use crate::{
    AppError, InstallationLock, InstallationLockGuard, Result, StoreOptions, VersionedFileStore,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityAccount {
    pub id: String,
    pub email: String,
}

#[derive(Debug, Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum AntigravitySwitchStatus {
    RestartRequested,
}

#[derive(Debug, Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AntigravitySwitchResult {
    pub account: AntigravityAccount,
    pub status: AntigravitySwitchStatus,
}

#[derive(Clone)]
pub(super) struct NativeSession {
    email: String,
    pub(super) shared_login: String,
}

#[derive(Deserialize)]
struct AuthIdentity {
    email: String,
}

#[derive(Deserialize)]
struct SharedIdentity<'a> {
    id_token_email: &'a str,
    token: SharedToken<'a>,
}

#[derive(Deserialize)]
struct SharedToken<'a> {
    refresh_token: &'a str,
}

impl NativeSession {
    pub(super) fn from_records(
        auth_status: String,
        oauth_topic: String,
        shared_login: String,
    ) -> Result<Self> {
        let email = auth_email(&auth_status).ok_or_else(incomplete_session)?;
        if oauth_topic.trim().is_empty() {
            return Err(incomplete_session());
        }
        let session = Self::from_shared(shared_login)?;
        if !session.email.eq_ignore_ascii_case(&email) {
            return Err(AppError::new(
                "ANTIGRAVITY_SESSION_IDENTITY_MISMATCH",
                "The legacy Agents record and the saved shared login have different accounts.",
            ));
        }
        Ok(Self { email, ..session })
    }

    pub(super) fn from_shared(shared_login: String) -> Result<Self> {
        let email = shared_login_identity(&shared_login)?;
        Ok(Self {
            email,
            shared_login,
        })
    }

    pub(super) fn from_cli(shared_login: String) -> Result<Self> {
        if shared_login.starts_with("go-keyring-base64:") {
            return Self::from_shared(shared_login);
        }
        Self::from_shared(format!(
            "go-keyring-base64:{}",
            STANDARD.encode(shared_login)
        ))
    }

    pub(super) fn email(&self) -> &str {
        &self.email
    }
}

pub(super) fn auth_email(status: &str) -> Option<String> {
    let identity: AuthIdentity = serde_json::from_str(status).ok()?;
    let email = identity.email.trim();
    (!email.is_empty()).then(|| email.to_owned())
}

fn shared_login_identity(keychain_value: &str) -> Result<String> {
    let decoded;
    let payload = if let Some(value) = keychain_value.strip_prefix("go-keyring-base64:") {
        decoded = STANDARD.decode(value).map_err(|_| incomplete_session())?;
        &decoded
    } else {
        keychain_value.as_bytes()
    };
    let identity: SharedIdentity<'_> =
        serde_json::from_slice(payload).map_err(|_| incomplete_session())?;
    let email = identity.id_token_email.trim();
    if identity.token.refresh_token.trim().is_empty() || email.is_empty() {
        return Err(incomplete_session());
    }
    Ok(email.to_owned())
}

pub(super) fn incomplete_session() -> AppError {
    AppError::new(
        "ANTIGRAVITY_SESSION_UNAVAILABLE",
        "No complete Agents session was found. Sign in to Antigravity and try again.",
    )
}

pub(super) trait SessionVault {
    fn load(&self, id: &str) -> Result<Option<NativeSession>>;
    fn save(&self, id: &str, session: &NativeSession) -> Result<()>;
    fn remove(&self, id: &str) -> Result<()>;
}

pub(super) trait DesktopApp {
    fn check_installed(&self) -> Result<()>;
    fn capture(&self) -> Result<NativeSession>;
    /// Returns whether the App was running before it was asked to quit.
    fn close(&self) -> Result<bool>;
    fn apply(&self, state: &NativeSession) -> Result<()>;
    fn open(&self) -> Result<()>;
}

#[derive(Clone, Default, Deserialize, Serialize)]
struct AccountCollection {
    accounts: Vec<AntigravityAccount>,
}

pub(super) struct AntigravityAccounts<'a> {
    store: VersionedFileStore<AccountCollection>,
    lock: InstallationLock,
    desktop: &'a dyn DesktopApp,
    vault: &'a dyn SessionVault,
}

impl<'a> AntigravityAccounts<'a> {
    pub(super) fn new(
        home: &Path,
        desktop: &'a dyn DesktopApp,
        vault: &'a dyn SessionVault,
    ) -> Self {
        let config = LamPaths::for_home(home).config_root();
        let lock = InstallationLock::new(config.join("antigravity-accounts.lock"), Duration::ZERO);
        let store = VersionedFileStore::new(
            config.join("antigravity-accounts.json"),
            lock.clone(),
            1,
            StoreOptions::default(),
        );
        Self {
            store,
            lock,
            desktop,
            vault,
        }
    }

    pub(super) fn list(&self) -> Result<Vec<AntigravityAccount>> {
        self.store
            .load_or_default()
            .map(|snapshot| snapshot.value.accounts)
    }

    pub(super) fn remember_current(&self) -> Result<AntigravityAccount> {
        self.desktop.check_installed()?;
        self.remember(|| self.desktop.capture())
    }

    pub(super) fn remember_authorized(&self, session: NativeSession) -> Result<AntigravityAccount> {
        self.remember(|| Ok(session))
    }

    fn remember(
        &self,
        capture: impl FnOnce() -> Result<NativeSession>,
    ) -> Result<AntigravityAccount> {
        let guard = self.lock.acquire_exclusive()?;
        self.remember_locked(&guard, &capture()?)
    }

    fn remember_locked(
        &self,
        guard: &InstallationLockGuard,
        session: &NativeSession,
    ) -> Result<AntigravityAccount> {
        let mut snapshot = self.store.load_locked(guard)?;
        if let Some(existing) = find_email(&snapshot.value.accounts, session.email()) {
            self.vault.save(&existing.id, session)?;
            return Ok(existing.clone());
        }

        let account = AntigravityAccount {
            id: Uuid::new_v4().to_string(),
            email: session.email().to_owned(),
        };
        self.vault.save(&account.id, session)?;
        snapshot.value.accounts.push(account.clone());
        if let Err(error) =
            self.store
                .compare_and_swap_locked(guard, snapshot.revision, &snapshot.value, None)
        {
            if let Err(cleanup) = self.vault.remove(&account.id) {
                return recovery_failed(&error, &cleanup);
            }
            return Err(error);
        }
        Ok(account)
    }

    pub(super) fn switch(&self, id: &str) -> Result<AntigravitySwitchResult> {
        let guard = self.lock.acquire_exclusive()?;
        let snapshot = self.store.load_locked(&guard)?;
        let account = snapshot
            .value
            .accounts
            .iter()
            .find(|account| account.id == id)
            .ok_or_else(|| {
                AppError::new(
                    "ANTIGRAVITY_ACCOUNT_NOT_FOUND",
                    "Antigravity account was not saved.",
                )
            })?;
        let target = self.vault.load(id)?.ok_or_else(incomplete_session)?;
        if !target.email().eq_ignore_ascii_case(&account.email) {
            return Err(AppError::new(
                "ANTIGRAVITY_SESSION_IDENTITY_MISMATCH",
                "Saved session belongs to another account.",
            ));
        }
        self.desktop.check_installed()?;
        self.restart_as(&guard, &target)?;
        Ok(AntigravitySwitchResult {
            account: account.clone(),
            status: AntigravitySwitchStatus::RestartRequested,
        })
    }

    pub(super) fn delete(&self, id: &str) -> Result<AntigravityAccount> {
        let guard = self.lock.acquire_exclusive()?;
        let mut snapshot = self.store.load_locked(&guard)?;
        let Some(index) = snapshot
            .value
            .accounts
            .iter()
            .position(|account| account.id == id)
        else {
            return Err(AppError::new(
                "ANTIGRAVITY_ACCOUNT_NOT_FOUND",
                "Antigravity account was not saved.",
            ));
        };
        let removed = snapshot.value.accounts.remove(index);
        self.store
            .compare_and_swap_locked(&guard, snapshot.revision, &snapshot.value, None)?;
        if let Err(error) = self.vault.remove(&removed.id) {
            snapshot.value.accounts.insert(index, removed);
            let latest = self.store.load_locked(&guard)?;
            if let Err(recovery) =
                self.store
                    .compare_and_swap_locked(&guard, latest.revision, &snapshot.value, None)
            {
                return recovery_failed(&error, &recovery);
            }
            return Err(error);
        }
        Ok(removed)
    }

    fn restart_as(&self, guard: &InstallationLockGuard, target: &NativeSession) -> Result<()> {
        let was_running = self.desktop.close()?;
        let previous = match self.capture_outgoing(guard) {
            Ok(session) => session,
            Err(error) => return self.reopen_after_failure(was_running, error),
        };
        if previous.email().eq_ignore_ascii_case(target.email()) {
            return self.desktop.open();
        }
        if let Err(error) = self
            .desktop
            .apply(target)
            .and_then(|()| self.desktop.open())
        {
            return self.restore_previous(&previous, was_running, error);
        }
        Ok(())
    }

    fn capture_outgoing(&self, guard: &InstallationLockGuard) -> Result<NativeSession> {
        let session = self.desktop.capture()?;
        self.remember_locked(guard, &session)?;
        Ok(session)
    }

    fn restore_previous(
        &self,
        previous: &NativeSession,
        was_running: bool,
        error: AppError,
    ) -> Result<()> {
        if let Err(recovery) = self.desktop.apply(previous) {
            return recovery_failed(&error, &recovery);
        }
        self.reopen_after_failure(was_running, error)
    }

    fn reopen_after_failure(&self, was_running: bool, error: AppError) -> Result<()> {
        if was_running {
            if let Err(recovery) = self.desktop.open() {
                return recovery_failed(&error, &recovery);
            }
        }
        Err(error)
    }
}

fn find_email<'a>(
    accounts: &'a [AntigravityAccount],
    email: &str,
) -> Option<&'a AntigravityAccount> {
    accounts
        .iter()
        .find(|account| account.email.eq_ignore_ascii_case(email))
}

fn recovery_failed<T>(initial: &AppError, recovery: &AppError) -> Result<T> {
    Err(AppError::new(
        "ANTIGRAVITY_RECOVERY_FAILED",
        format!(
            "Antigravity operation failed ({}); recovery failed ({}).",
            initial.code, recovery.code
        ),
    ))
}
