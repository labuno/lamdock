# Todo: Add Antigravity Saved Account Deletion

- **Status**: 验证成功
- **Scope**: Antigravity saved account deletion across Rust service, Tauri command, frontend API, and Overview UI
- **Baseline**: local workspace

## Why

LamDock currently supports listing, saving, authorizing, and switching Antigravity accounts, but provides no way to delete a saved Antigravity account from the store and Keychain vault.

## Behavior

- **Input**: User clicks the top-right `...` (`More options`) button on a saved Antigravity account card (either an inactive saved card or the active card when it is saved in LamDock), selects `Delete` from the dropdown menu, and confirms in the `Delete Antigravity Account` modal.
- **Output**:
  - Backend acquires the exclusive `antigravity-accounts.lock`, removes the account from `antigravity-accounts.json`, deletes its `lam.antigravity.account` Keychain entry via `SessionVault::remove`, and returns the removed `AntigravityAccount`.
  - Frontend closes the confirmation modal, refreshes the Antigravity overview, updates account counts, and shows a status message.
- **Constraints/errors**:
  - Deleting a saved account never modifies or signs out the live Antigravity Agents App session (`gemini`/`antigravity` shared login).
  - Deleting a missing account returns `ANTIGRAVITY_ACCOUNT_NOT_FOUND`.
  - If `SessionVault::remove` fails, the account record is restored in `antigravity-accounts.json` (or `ANTIGRAVITY_RECOVERY_FAILED` is returned if rollback also fails).
  - Concurrent lock contention returns `STORE_LOCK_TIMEOUT`; UI disables delete/switch actions while switching or deleting.

## Test first

- Normal:
  - Rust: deleting a saved account removes it from `antigravity-accounts.json` and `SessionVault`, preserves other accounts, and does not touch `DesktopApp`.
  - Frontend: clicking Delete on a saved Antigravity card opens confirmation modal, cancelling keeps it, confirming invokes `deleteAntigravityAccount(id)` and refreshes the overview; also works on an active saved account while keeping the live local card visible without a Delete button afterwards.
- Edge/invalid:
  - Rust: deleting an unknown account ID returns `ANTIGRAVITY_ACCOUNT_NOT_FOUND` without touching vault or desktop.
- Error/state conflict:
  - Rust: `SessionVault::remove` failure rolls back the JSON store entry; exclusive lock held returns `STORE_LOCK_TIMEOUT`.
  - Frontend: backend error shows an alert in the modal without losing the account card and allows retry; duplicate clicks while deleting are prevented.
- Expected RED: `AntigravityAccounts::delete`, `delete_antigravity_account`, `api.deleteAntigravityAccount`, and Antigravity card Delete UI do not exist yet.

## Implementation

1. Added `AntigravityAccounts::delete(&self, id: &str) -> Result<AntigravityAccount>` in `services/antigravity/accounts.rs`.
2. Exported `delete_antigravity_account` from `services/antigravity/desktop.rs`, `services/antigravity.rs`, and registered Tauri command `delete_antigravity_account` in `commands/mod.rs` and `main.rs`.
3. Added `deleteAntigravityAccount(accountId)` in `apps/desktop/src/lib/api.ts`.
4. Wired the top-right `...` (`More options`) overflow dropdown menu (`AntigravityAccountMenu`, matching Codex cards' `.cardMenuContainer` / `.cardMenuDropdown` styling and outside-click dismissal) with `Delete` on saved Antigravity cards (`AntigravitySavedAccounts` and saved `AntigravityModels`) in `views.tsx`, and confirmation modal + handler in `App.tsx`.

Non-goals: Signing out the official Antigravity Agents App or modifying Codex account deletion.

## Verification

- Focused:
  - `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib antigravity`
  - `cd apps/desktop && npm test -- src/lib/api.test.ts src/App.handoff.test.tsx -t "Antigravity"`
- Regression/lint/build:
  - `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib --test phase1_core`
  - `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --bin localagentmanager --locked`
  - `cd apps/desktop && npm test && npm run lint && npm run build`

## Evidence

- RED:
  - Rust: `cargo test ... --lib antigravity` failed with `E0599: no method named delete found for struct AntigravityAccounts`.
  - Frontend: `npm test -- src/lib/api.test.ts src/App.handoff.test.tsx -t "Antigravity"` failed with `TypeError: deleteAntigravityAccount is not a function` and missing `Delete` button on Antigravity account cards.
- GREEN:
  - Rust focused (`antigravity`): 30 passed, 0 failed.
  - Rust regression (`--lib` + `--test phase1_core`): 94/94 lib + 75/75 core integration tests passed; `cargo check --bin localagentmanager --locked` passed.
  - Frontend full suite (`npm test`): 30 test files, 358 passed, 0 failed.
  - Frontend `npm run lint` and `npm run build` (`tsc && vite build`): passed cleanly.
- Changed files:
  - `apps/desktop/src-tauri/src/services/antigravity/accounts.rs`
  - `apps/desktop/src-tauri/src/services/antigravity/account_tests.rs`
  - `apps/desktop/src-tauri/src/services/antigravity/desktop.rs`
  - `apps/desktop/src-tauri/src/services/antigravity.rs`
  - `apps/desktop/src-tauri/src/commands/mod.rs`
  - `apps/desktop/src-tauri/src/main.rs`
  - `apps/desktop/src/lib/api.ts`
  - `apps/desktop/src/lib/api.test.ts`
  - `apps/desktop/src/routes/views.tsx`
  - `apps/desktop/src/App.tsx`
  - `apps/desktop/src/App.handoff.test.tsx`
- Remaining limitation: Needs desktop rebuild/restart to run the updated UI & backend in the installed LamDock app.

## Done

- [x] Test was written first and RED observed, or exception recorded.
- [x] Implementation stays in scope.
- [x] Focused and relevant regression checks pass.
- [x] Status is 验证成功.
