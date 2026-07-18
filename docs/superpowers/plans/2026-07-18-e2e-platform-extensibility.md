# E2E Platform Extensibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make E2E target addition capability-safe, profile-safe, and genuinely runnable across future platforms and remote sessions.

**Architecture:** Derive target types from one canonical registry, declare semantic harness capabilities, resolve specs from structured eligibility, and route platform differences through focused adapters. Separate logical targets from execution profiles and compose local/remote sessions in target configs.

**Tech Stack:** TypeScript, WebdriverIO 9, Appium, Node test runner, pnpm.

---

### Task 1: Canonical targets and semantic capabilities

**Files:**
- Modify: `e2e/harness/core/target.ts`
- Test: `e2e/tests/unit/target.test.ts`
- Test: `e2e/tests/unit/futureTargets.test.ts`

- [x] Add failing type/runtime tests for canonical target identity, independent capabilities, and invalid target lookup.
- [x] Run the focused tests and confirm the intended failures.
- [x] Replace the hand-written product-of-unions interface with a literal target registry and derived union.
- [x] Declare `supports` for current and future targets; remove the exclusive `input` field.
- [x] Run focused tests and type checking until green.
- [x] Review the result for day-zero naming and remove compatibility aliases.

### Task 2: Capability-aware suite and spec eligibility

**Files:**
- Modify: `e2e/config/suites.ts`
- Modify: `e2e/tests/unit/suites.test.ts`
- Modify: `e2e/tests/unit/futureTargets.test.ts`

- [x] Add failing tests showing mobile targets exclude web performance, unsupported visuals, wheel-only viewport coverage, and Mac2 shell specs.
- [x] Run focused tests and confirm they fail under `nativeOnly`.
- [x] Replace `nativeOnly` with `platforms` and `requires`, including narrow spec overrides.
- [x] Rename the primary `native` suite to `macos-shell` and update commands/tests without aliases.
- [x] Add a contract test proving every selected spec satisfies its target requirements.
- [x] Add a source-inventory contract proving shared semantic scenarios remain single-source and are not generated/copied per platform.
- [x] Run suite/future-target tests and type checking until green.

### Task 3: Accessibility selection and file transport adapters

**Files:**
- Modify: `e2e/harness/core/element.ts`
- Modify: `e2e/harness/editor/selection.ts`
- Rename: `e2e/harness/core/native.ts` to `e2e/harness/core/macosShell.ts`
- Modify: `e2e/harness/core/files.ts`
- Modify: macOS shell specs and related unit tests

- [x] Add failing iOS/Android selection-strategy tests.
- [x] Add failing file-transport capability tests for unsupported targets.
- [x] Move selection marker/name behavior into the total accessibility strategy.
- [x] Rename the Mac2 shell API explicitly and route file import through a capability adapter.
- [x] Run focused tests and type checking until green.
- [x] Review boundaries so editor code depends only on semantic accessibility operations.

### Task 4: Input capability resolution

**Files:**
- Modify: `e2e/harness/core/input.ts`
- Modify: `e2e/harness/core/touch.ts`
- Modify: `e2e/harness/core/app.ts`
- Modify: `e2e/tests/unit/input.test.ts`
- Modify: `e2e/tests/unit/futureTargets.test.ts`

- [x] Add failing tests for multi-modal capability lookup and missing adapter failure.
- [x] Resolve input bindings from target capabilities/adapters rather than one `input` discriminator.
- [x] Keep the public semantic input surface stable and preserve typed unavailable-capability errors.
- [x] Run focused and full unit tests until green.

### Task 5: Complete the platform adapter registry

**Files:**
- Create: `e2e/harness/core/adapters.ts`
- Modify: `e2e/harness/core/session.ts`
- Modify: `e2e/harness/core/artifacts.ts`
- Modify: `e2e/harness/editor/visual.ts`
- Modify: `e2e/config/createWdioConfig.ts`
- Test: adapter, visual, session, and artifact unit tests

- [x] Add failing coverage tests for accessibility, input, file, visual, session, and evidence adapter slots.
- [x] Define a total capability-definition registry that distinguishes adapter-backed from eligibility-only capabilities.
- [x] Register all six focused adapter boundaries with no implicit web/macOS fallback.
- [x] Prove every adapter-backed capability declared by every target resolves an implementation.
- [x] Run focused and full unit tests until green.

### Task 6: Execution profiles and collision-free output

**Files:**
- Create: `e2e/config/executionProfile.ts`
- Modify: `e2e/config/createWdioConfig.ts`
- Modify: `e2e/config/wdio.web.ts`
- Modify: `e2e/config/wdio.macos.ts`
- Modify: `e2e/config/wdio.ios.ts`
- Modify: `e2e/config/wdio.android.ts`
- Modify: `e2e/harness/editor/visualProfile.ts`
- Modify: artifact and visual tests

- [x] Add failing tests proving device/OS/profile variants produce distinct baseline and artifact keys.
- [x] Add failing tests proving two run identities of the same execution profile produce distinct artifact roots.
- [x] Implement validated execution profiles with deterministic keys.
- [x] Require an explicit run identity for automated/parallel execution and generate a collision-resistant local default.
- [x] Pass profiles explicitly into WDIO configuration and artifact owners.
- [x] Derive visual baseline keys from the verified visual profile.
- [x] Run focused tests and type checking until green.

### Task 7: Compose remote sessions

**Files:**
- Modify: `e2e/config/remoteProvider.ts`
- Modify: `e2e/config/wdio.ios.ts`
- Modify: `e2e/config/wdio.android.ts`
- Modify: `e2e/config/wdio.web.ts`
- Modify: `e2e/config/wdio.macos.ts`
- Modify: `e2e/tests/unit/futureTargets.test.ts`

- [x] Add failing config tests showing a server-visible remote app reference replaces the local app and bypasses local existence checks.
- [x] Add failing tests proving every target config remains local and credential-free when remote settings are absent.
- [x] Create one local/remote session composition function used by every target config.
- [x] Ensure no provider SDK or provider detail enters scenarios/harness.
- [x] Run focused tests and type checking until green.

### Task 8: Full verification and documentation alignment

**Files:**
- Modify: `docs/superpowers/plans/2026-07-15-cross-platform-e2e-canvas-accessibility.md`
- Do not modify the user-owned untracked `e2e/README.md` or generated rule copies.

- [x] Run `pnpm --filter=e2e test:unit`.
- [x] Run `pnpm --filter=e2e check-types`.
- [x] Run repository formatting/checks for touched files.
- [x] Review every target branch and ensure new platforms are additive through registries.
- [x] Update the permanent plan status truthfully, leaving live device proofs pending.
- [x] Inspect `git diff --check` and the final diff for unrelated/user-owned changes.
