use super::accounts::*;
use crate::{AppError, Result};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use tempfile::tempdir;

const A: &str = "a@example.test";
const B: &str = "b@example.test";

#[derive(Default)]
struct Vault {
    sessions: RefCell<HashMap<String, NativeSession>>,
    fail_remove: Cell<bool>,
}

impl SessionVault for Vault {
    fn load(&self, id: &str) -> Result<Option<NativeSession>> {
        Ok(self.sessions.borrow().get(id).cloned())
    }

    fn save(&self, id: &str, session: &NativeSession) -> Result<()> {
        self.sessions
            .borrow_mut()
            .insert(id.into(), session.clone());
        Ok(())
    }

    fn remove(&self, id: &str) -> Result<()> {
        if self.fail_remove.get() {
            return Err(AppError::new(
                "ANTIGRAVITY_KEYCHAIN_FAILED",
                "Could not delete saved session.",
            ));
        }
        self.sessions.borrow_mut().remove(id);
        Ok(())
    }
}

struct Desktop {
    state: RefCell<NativeSession>,
    calls: RefCell<Vec<&'static str>>,
    running: Cell<bool>,
    fail_exit: Cell<bool>,
    fail_write: Cell<bool>,
    fail_launch: Cell<bool>,
}

impl Desktop {
    fn new() -> Self {
        Self {
            state: RefCell::new(session(A, "a1")),
            calls: RefCell::new(Vec::new()),
            running: Cell::new(true),
            fail_exit: Cell::new(false),
            fail_write: Cell::new(false),
            fail_launch: Cell::new(false),
        }
    }
}

impl DesktopApp for Desktop {
    fn check_installed(&self) -> Result<()> {
        self.calls.borrow_mut().push("preflight");
        Ok(())
    }

    fn capture(&self) -> Result<NativeSession> {
        self.calls.borrow_mut().push("capture");
        Ok(self.state.borrow().clone())
    }

    fn close(&self) -> Result<bool> {
        self.calls.borrow_mut().push("close");
        if self.fail_exit.get() {
            return Err(AppError::new("TEST_EXIT_FAILED", "App did not quit"));
        }
        Ok(self.running.replace(false))
    }

    fn apply(&self, state: &NativeSession) -> Result<()> {
        assert!(!self.running.get());
        self.calls.borrow_mut().push("apply");
        *self.state.borrow_mut() = state.clone();
        if self.fail_write.replace(false) {
            return Err(AppError::new("TEST_WRITE_FAILED", "Partial write"));
        }
        Ok(())
    }

    fn open(&self) -> Result<()> {
        self.calls.borrow_mut().push("open");
        if self.fail_launch.replace(false) {
            return Err(AppError::new("TEST_OPEN_FAILED", "App did not open"));
        }
        self.running.set(true);
        Ok(())
    }
}

fn session(email: &str, token: &str) -> NativeSession {
    NativeSession::from_records(
        serde_json::json!({"email": email, "apiKey": token}).to_string(),
        format!("oauth-{token}"),
        serde_json::json!({"id_token_email": email, "token": {"refresh_token": token}}).to_string(),
    )
    .unwrap()
}

#[test]
fn saves_authorized_session_without_touching_the_active_app() {
    let directory = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(directory.path(), &desktop, &vault);
    let authorized = || {
        NativeSession::from_cli(
            serde_json::json!({"id_token_email": B, "token": {"refresh_token": "b"}}).to_string(),
        )
        .unwrap()
    };
    let saved = accounts.remember_authorized(authorized()).unwrap();
    assert_eq!(saved.email, B);
    assert_eq!(accounts.remember_authorized(authorized()).unwrap(), saved);
    assert_eq!(accounts.list().unwrap(), vec![saved.clone()]);
    assert_eq!(desktop.state.borrow().email(), A);
    assert!(desktop.calls.borrow().is_empty());
    accounts.switch(&saved.id).unwrap();
    assert_eq!(desktop.state.borrow().email(), B);
    let saved_a = accounts
        .list()
        .unwrap()
        .into_iter()
        .find(|account| account.email == A)
        .unwrap();
    accounts.switch(&saved_a.id).unwrap();
    assert_eq!(desktop.state.borrow().email(), A);
}

#[test]
fn accounts_persist_without_exposing_native_secrets_and_resaving_preserves_id() {
    let dir = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    assert!(accounts.list().unwrap().is_empty());
    let a = accounts.remember_current().unwrap();
    desktop.state.replace(session(B, "b1"));
    let b = accounts.remember_current().unwrap();
    desktop.state.replace(session(A, "refreshed-private-token"));
    assert_eq!(accounts.remember_current().unwrap(), a);

    let reopened = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    assert_eq!(reopened.list().unwrap(), [a.clone(), b]);
    let body =
        std::fs::read_to_string(dir.path().join(".lam/config/antigravity-accounts.json")).unwrap();
    assert!(!body.contains("refreshed-private-token"));
    assert!(vault
        .load(&a.id)
        .unwrap()
        .unwrap()
        .shared_login
        .as_str()
        .contains("refreshed-private-token"));
}

#[test]
fn rejects_partial_and_mismatched_native_identity_without_leaking_tokens() {
    let result = NativeSession::from_records(
        serde_json::json!({"email": A}).to_string(),
        "opaque".into(),
        serde_json::json!({"id_token_email": B, "token": {"refresh_token": "private"}}).to_string(),
    );
    let error = result.err().expect("mismatched identity");
    assert_eq!(error.code, "ANTIGRAVITY_SESSION_IDENTITY_MISMATCH");
    assert!(!error.to_string().contains("private"));
    assert!(NativeSession::from_records("{}".into(), "".into(), "{}".into()).is_err());
}

#[test]
fn switch_replays_saved_account_after_close_and_keeps_latest_outgoing_session() {
    let dir = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    let a = accounts.remember_current().unwrap();
    desktop.state.replace(session(B, "b1"));
    let b = accounts.remember_current().unwrap();
    desktop.state.replace(session(A, "a2"));
    desktop.calls.borrow_mut().clear();

    let switched = accounts.switch(&b.id).unwrap();
    assert_eq!(switched.account, b);
    assert_eq!(switched.status, AntigravitySwitchStatus::RestartRequested);
    assert_eq!(desktop.state.borrow().email(), B);
    assert_eq!(
        *desktop.calls.borrow(),
        ["preflight", "close", "capture", "apply", "open"]
    );

    accounts.switch(&a.id).unwrap();
    assert!(desktop.state.borrow().shared_login.as_str().contains("a2"));
}

#[test]
fn switching_a_missing_account_does_not_touch_the_app() {
    let dir = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    let err = accounts.switch("unknown").unwrap_err();
    assert_eq!(err.code, "ANTIGRAVITY_ACCOUNT_NOT_FOUND");
    assert!(desktop.calls.borrow().is_empty());
}

#[test]
fn switch_recovers_the_previous_session_when_write_or_launch_fails() {
    for during_launch in [false, true] {
        let dir = tempdir().unwrap();
        let desktop = Desktop::new();
        let vault = Vault::default();
        let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);
        desktop.state.replace(session(B, "b1"));
        let b = accounts.remember_current().unwrap();
        desktop.state.replace(session(A, "a1"));
        desktop.fail_write.set(!during_launch);
        desktop.fail_launch.set(during_launch);

        assert!(accounts.switch(&b.id).is_err());
        assert_eq!(desktop.state.borrow().email(), A);
        assert!(desktop.running.get());
    }
}

#[test]
fn failed_exit_never_writes_and_an_already_closed_app_can_switch() {
    let dir = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    desktop.state.replace(session(B, "b1"));
    let b = accounts.remember_current().unwrap();
    desktop.state.replace(session(A, "a1"));
    desktop.calls.borrow_mut().clear();

    desktop.fail_exit.set(true);
    assert_eq!(accounts.switch(&b.id).unwrap_err().code, "TEST_EXIT_FAILED");
    assert_eq!(*desktop.calls.borrow(), ["preflight", "close"]);
    assert_eq!(desktop.state.borrow().email(), A);

    desktop.fail_exit.set(false);
    desktop.running.set(false);
    accounts.switch(&b.id).unwrap();
    assert_eq!(desktop.state.borrow().email(), B);
    assert!(desktop.running.get());
}

#[test]
fn target_vault_entry_is_required_and_a_running_switch_rejects_a_second_request() {
    let dir = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    let a = accounts.remember_current().unwrap();
    desktop.calls.borrow_mut().clear();

    let lock = crate::InstallationLock::new(
        dir.path().join(".lam/config/antigravity-accounts.lock"),
        std::time::Duration::ZERO,
    );
    let held = lock.acquire_exclusive().unwrap();
    assert_eq!(
        accounts.switch(&a.id).unwrap_err().code,
        "STORE_LOCK_TIMEOUT"
    );
    drop(held);

    vault.remove(&a.id).unwrap();
    assert_eq!(
        accounts.switch(&a.id).unwrap_err().code,
        "ANTIGRAVITY_SESSION_UNAVAILABLE"
    );
    assert!(desktop.calls.borrow().is_empty());
}

#[test]
fn decodes_the_native_go_keyring_encoding_without_returning_secrets() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let payload = serde_json::json!({
        "id_token_email": "A@EXAMPLE.TEST",
        "token": {"refresh_token": "test-secret"},
    });
    let state = NativeSession::from_records(
        serde_json::json!({"email": A}).to_string(),
        "topic".into(),
        format!("go-keyring-base64:{}", STANDARD.encode(payload.to_string())),
    )
    .unwrap();
    assert_eq!(state.email(), A);
}

#[test]
fn deletes_saved_account_from_store_and_vault_without_touching_desktop() {
    let dir = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    let a = accounts.remember_current().unwrap();
    desktop.state.replace(session(B, "b1"));
    let b = accounts.remember_current().unwrap();
    desktop.state.replace(session(A, "a1"));
    desktop.calls.borrow_mut().clear();

    let removed = accounts.delete(&b.id).unwrap();
    assert_eq!(removed, b);
    assert_eq!(accounts.list().unwrap(), vec![a.clone()]);
    assert!(vault.load(&b.id).unwrap().is_none());
    assert!(vault.load(&a.id).unwrap().is_some());
    assert!(desktop.calls.borrow().is_empty());
    assert_eq!(desktop.state.borrow().email(), A);

    let reopened = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    assert_eq!(reopened.list().unwrap(), vec![a]);
}

#[test]
fn deleting_missing_account_returns_not_found_without_side_effects() {
    let dir = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);

    let err = accounts.delete("unknown").unwrap_err();
    assert_eq!(err.code, "ANTIGRAVITY_ACCOUNT_NOT_FOUND");
    assert!(desktop.calls.borrow().is_empty());
}

#[test]
fn delete_rolls_back_store_on_vault_failure_and_respects_lock() {
    let dir = tempdir().unwrap();
    let desktop = Desktop::new();
    let vault = Vault::default();
    let accounts = AntigravityAccounts::new(dir.path(), &desktop, &vault);
    let a = accounts.remember_current().unwrap();

    let lock = crate::InstallationLock::new(
        dir.path().join(".lam/config/antigravity-accounts.lock"),
        std::time::Duration::ZERO,
    );
    let held = lock.acquire_exclusive().unwrap();
    assert_eq!(
        accounts.delete(&a.id).unwrap_err().code,
        "STORE_LOCK_TIMEOUT"
    );
    drop(held);

    vault.fail_remove.set(true);
    let err = accounts.delete(&a.id).unwrap_err();
    assert_eq!(err.code, "ANTIGRAVITY_KEYCHAIN_FAILED");
    assert_eq!(accounts.list().unwrap(), vec![a.clone()]);
    assert!(vault.load(&a.id).unwrap().is_some());
}
