# Todo: Prevent Antigravity Quota Refresh From Opening Google Login

- **Status**: 验证成功
- **Scope**: `apps/desktop/src-tauri/src/services/antigravity/cli.rs` CLI quota fallback execution
- **Baseline**: local workspace

## Why

LamDock polls `get_antigravity_quota` every 2 minutes from the main window and tray. When the local Antigravity language server is unavailable, `cli::get_quota()` falls back to `agy -p /usage --output-format json --print-timeout 15s`, which launches the default browser to `accounts.google.com/o/oauth2/auth` and hangs for up to 60 seconds whenever `agy` requires authentication.

## Behavior

- **Input**: Background quota fallback runs `agy -p /usage --output-format json --print-timeout 15s` with `stdin` closed.
- **Output**:
  - When `agy` succeeds without triggering interactive auth, returns parsed `AntigravityQuotaResponse`.
  - When `agy` attempts to launch a browser (`open`/`xdg-open`/`BROWSER`) or prints an interactive auth prompt on stdout/stderr, LamDock blocks the browser launch, kills the `agy` process group immediately, and returns a clean error message.
  - When `agy` hangs past the hard timeout, LamDock kills the process group and returns a clean error message.
- **Constraints/errors**:
  - Must never open a browser window or tab during quota polling.
  - Must not break normal authenticated `agy -p /usage` calls (keeps keychain access intact on macOS).
  - Temporary shim directory is cleaned up automatically after each call.

## Test first

- Normal: fake CLI returning valid JSON `/usage` response parses groups and buckets successfully.
- Edge/invalid: fake CLI attempting to invoke `open` (or `xdg-open` / `$BROWSER`) is blocked from opening a real browser, killed immediately without waiting for sleep/timeout, and returns a sign-in error.
- Error/state conflict: fake CLI printing `"Authentication required. Please visit the URL to log in:"` and waiting 60s on stderr is terminated promptly and returns a sign-in error; hanging CLI exceeding hard timeout is killed promptly.
- Expected RED: current `cli.rs` uses plain `.output()` with no browser shim, no auth-prompt abort, and no hard timeout helper.

## Implementation

Refactored `cli.rs` to run the CLI command via `run_quota_command`:
1. Creates a temp directory containing blocking `open` and `xdg-open` shims that touch a marker file and exit 1, prepends it to `PATH`, and sets `BROWSER` to the blocking shim.
2. Spawns the CLI in its own Unix process group (`process_group(0)`) with `Stdio::null()` stdin and piped stdout/stderr, monitoring stdout/stderr and the shim marker file with a hard 18s wall-clock timeout.
3. Immediately terminates the entire process group via `SIGKILL` if the shim fires, interactive auth output appears, or the timeout expires.

Non-goals: Changing explicit user-initiated OAuth enrollment in `enrollment.rs` or removing the `agy` CLI fallback for signed-in users.

## Verification

- Focused: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib antigravity`
- Regression/lint/build: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib --test phase1_core`, `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --bin localagentmanager --locked`, `rustfmt --check`

## Evidence

- RED:
  - `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib antigravity` failed compilation with `E0425: cannot find function run_quota_command` in `cli_tests.rs`.
  - First implementation attempt caught a real Unix subprocess bug where killing only the shell left child `sleep 30` holding pipes open (3 tests failed at 30.19s); switching to `process_group(0)` + `SIGKILL` to `-pgid` fixed all 3.
- GREEN:
  - `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib antigravity`: 30 passed, 0 failed in 0.40s.
  - `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib`: 94/94 passed (93 in sandbox + 1 loopback proxy test verified outside sandbox).
  - `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --test phase1_core`: 75 passed, 0 failed (including `antigravity_uses_cli_quota_without_an_ide_in_automatic_mode`).
  - `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --bin localagentmanager --locked`: passed.
- Changed files:
  - `apps/desktop/src-tauri/src/services/antigravity/cli.rs`
  - `apps/desktop/src-tauri/src/services/antigravity/cli_tests.rs`
- Remaining limitation: Needs desktop rebuild/restart for the running packaged LamDock app to pick up the updated binary.

## Done

- [x] Test was written first and RED observed, or exception recorded.
- [x] Implementation stays in scope.
- [x] Focused and relevant regression checks pass.
- [x] Status is 验证成功.
