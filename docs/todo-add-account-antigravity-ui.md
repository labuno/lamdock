# Todo: Redesign Add Account chooser (Option A) and Antigravity account modal

- **Status**: 验证成功
- **Scope**: Add Account type chooser (Option A single-column horizontal rows) and Step 2 Antigravity Account modal layout (unified header, two method cards, full-bleed footer).
- **Baseline**: `agent/20261130-antigravity-ui` @ `648b7684d94ca3e863643b0aef2a1e4533bf25bb`

## Why

The Add Account chooser renders 3 cards in a 2-column grid leaving an unbalanced empty bottom-right cell, duplicates Close/Cancel controls, and indents `.modalFoot` inside `.modalBody`. The Antigravity step shows an extra sub-header bar, sparse body copy that never explains `Save current account`, and ungrouped footer actions.

## Behavior

- **Input**: Opening the global `Add Account` modal, selecting `Antigravity Account`, triggering `Sign in with Google` or `Save current account`, navigating back via header back button, or closing via header `×` / footer `Cancel`.
- **Output**:
  - Step 1 (`choose`): single-column stacked horizontal cards (`Codex Account`, `Antigravity Account`, `External API`) with tinted icon badges and trailing chevrons, icon-only `Close` (`×`) button in `.modalHead`, and no redundant bottom `Cancel` footer.
  - Step 2 (`antigravity`): unified header (`←` back button `aria-label="Choose account type"` + `Add Antigravity Account` title + `×` close icon, no `.accountTypeBranchBar`), two explanatory method cards (`Sign in with Google` marked `Recommended` + primary button `aria-label="Sign in with Google"`, and `Save current account` + secondary button `aria-label="Save current account"`), styled `status`/`alert` feedback, and edge-to-edge `Shell.Modal` `footer` with right-aligned `Cancel`.
- **Constraints/errors**: Preserve in-flight Google authorization cancellation on unmount/close/back, single-flight busy disablement, retry after error, existing Codex and External API flows, and `ui-smoke.mjs` assertions. Do not redesign Codex internal tabs/forms in this task.

## Test first

- Normal: Step 1 chooser renders icon-only `Close`, no bottom `Cancel`, and 3 horizontal rows (`Codex Account`, `Antigravity Account`, `External API`) with icon badges and chevrons. Step 2 Antigravity renders unified header `Add Antigravity Account` with header back button, no `.accountTypeBranchBar`, both method cards (`Recommended` badge + descriptions), and full-bleed `.modalFoot` outside `.modalBody`.
- Edge/invalid: Returning via header back button restores the Step 1 chooser; `Shell.Modal` keeps default text `Close` for callers not opting into `closeIcon`.
- Error/state conflict: Cancelling via header back button or `×` close button during pending Google authorization calls `cancelAntigravityAuthorization` with the exact request ID and ignores late resolution.
- Expected RED: New assertions fail because Step 1 still renders text `Close` and bottom `Cancel`, and Step 2 still uses `Add Account` heading + `.accountTypeBranchBar` + `.modalFoot` nested inside `.modalBody` without method cards.

## Implementation

- Extend `Shell.Modal` in `apps/desktop/src/components/shell.tsx` with optional `headerLeading`, `closeIcon`, and `footerClassName` props.
- Add vector icons (`IconArrowLeft`, `IconChevronRight`, `IconOrbit`, `IconGoogle`) in `apps/desktop/src/components/icons.tsx`.
- Update `Add Account` chooser and Antigravity branch header/footer wiring in `apps/desktop/src/App.tsx` (leaving Codex and External API branch internals unchanged).
- Redesign `apps/desktop/src/components/antigravity-account-flow.tsx` into the two-card method layout with styled status/alert feedback.
- Update styles in `apps/desktop/src/styles.css` and `apps/desktop/src/workspace.css` for both light and dark themes.
- Non-goals: No changes to Codex internal tabs/forms, External API form internals, or Rust/Tauri backend commands.

## Verification

- Focused: `npx vitest run src/components/shell.test.tsx src/App.handoff.test.tsx`
- Regression/lint/build: `npm test`, `npm run lint`, `npm run build`, `npm run test:ui`, `npx prettier --check <changed-files>`

## Evidence

- RED: `npm --prefix apps/desktop run test -- src/components/shell.test.tsx src/App.handoff.test.tsx` failed with 3 expected failures (Modal missing `headerLeading`/icon-only `Close`, Step 1 still rendering text `Close` and bottom `Cancel`, Step 2 still using `Add Account` heading + `.accountTypeBranchBar`).
- GREEN:
  - Focused: `npm --prefix apps/desktop run test -- src/components/shell.test.tsx src/App.handoff.test.tsx` -> 2 files, 75/75 passed.
  - Regression: `npm --prefix apps/desktop run test` -> 30 files, 347/347 passed.
  - UI smoke: `node apps/desktop/scripts/ui-smoke.mjs` -> `UI smoke passed`.
  - Lint: `npm --prefix apps/desktop run lint` -> passed with 0 errors/warnings.
  - Build: `npm --prefix apps/desktop run build` -> `tsc && vite build` succeeded cleanly.
- Changed files:
  - `apps/desktop/src/components/icons.tsx`
  - `apps/desktop/src/components/shell.tsx`
  - `apps/desktop/src/components/antigravity-account-flow.tsx`
  - `apps/desktop/src/App.tsx`
  - `apps/desktop/src/styles.css`
  - `apps/desktop/src/workspace.css`
  - `apps/desktop/src/components/shell.test.tsx`
  - `apps/desktop/src/App.handoff.test.tsx`
- Remaining limitation: Codex and External API branches intentionally keep their existing internals until the Codex UI mockup is reviewed.

## Done

- [x] Test was written first and RED observed, or exception recorded.
- [x] Implementation stays in scope.
- [x] Focused and relevant regression checks pass.
- [x] Status is 验证成功.
