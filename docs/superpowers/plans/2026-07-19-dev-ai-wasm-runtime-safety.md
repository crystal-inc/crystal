# Dev AI and WASM Runtime Safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guarantee live Dev AI replacement and bootstrap cleanup while ensuring Turbo can never bypass runtime WASM fingerprint validation.

**Architecture:** Dev AI session replacement is serialized against the real runtime's active registry using an abortable, deadline-bounded condition wait. Bootstrap errors abort the shared controller before error publication. Turbo executes uncacheable fingerprint validation for every affected consumer and exposes `RUSTFLAGS` in its task definition.

**Tech Stack:** TypeScript, React 19, Vitest, `@repo/ai/runtime`, Bash, Turborepo.

---

### Task 1: Real runtime Dev AI supersession

**Files:**
- Create: `packages/client/product/__tests__/platform/devAi.realRuntime.lifecycle.test.ts`
- Modify: `packages/client/product/__tests__/platform/devAi.lifecycle.test.ts`
- Modify: `packages/client/product/src/dev/DevAi.tsx`

- [ ] **Step 1: Write the failing real-runtime regression**

Use the real `runExperiment`, `stopAll`, `listActiveRuns`, `experimentRegistry`,
and `flow`. Register a controlled `autocomplete` flow that waits after abort
until the test releases cleanup. Start session A, then session B. Assert B stays
pending while A remains in `listActiveRuns`; release A and assert B receives a
different active run whose signal is not aborted.

- [ ] **Step 2: Run RED**

Run:

```text
pnpm --filter @repo/product test -- --run __tests__/platform/devAi.realRuntime.lifecycle.test.ts
```

Expected: FAIL because the current second start receives A's aborted run id.

- [ ] **Step 3: Implement session replacement**

In `DevAi.tsx`, make an owned session record with an internal supersession
controller. Cleanup must abort the internal controller, stop only the owned run
(or the experiment during the promise-resolution window), dispose the install,
and remove the caller listener. Before installing, await an autocomplete-free
registry with a helper shaped as:

```ts
await waitForExperimentInactive('autocomplete', {
  callerSignal,
  supersededSignal,
  timeoutMs: 5_000,
  pollMs: 10,
});
```

The helper holds at most one timer and two abort listeners, removes all three on
every exit, throws a clear timeout error, and never starts while an active entry
remains. Supersession/caller abort exits quietly after owned cleanup; timeout is
reported as a genuine startup failure.

Extend the existing unit suite's full `@repo/ai/runtime` mock with
`listActiveRuns` so it continues to exercise the isolated abort windows after
the production module imports the public registry query.

- [ ] **Step 4: Run GREEN and existing lifecycle tests**

Run the real-runtime regression and `devAi.lifecycle.test.ts`; expect both files
to pass with no leaked active run after cleanup.

### Task 2: Bootstrap rejection cleanup

**Files:**
- Modify: `packages/client/product/src/features/editor/core/workspace/__tests__/useBootstrapWorkspace.dom.test.tsx`
- Modify: `packages/client/product/src/features/editor/core/workspace/useBootstrapWorkspace.ts`

- [ ] **Step 1: Write the failing post-AI bootstrap regression**

Make `bootstrapBundledFonts` reject once after the mocked `startDevAi` captures
its signal. Resolve `WorkspaceDoc.open`, then assert the hook reaches `error`
with the original message and the captured signal is aborted.

- [ ] **Step 2: Run RED**

Run the single DOM test file. Expected: FAIL because the controller remains
unaborted after the post-AI failure.

- [ ] **Step 3: Implement error-path abort**

In the promise rejection handler, snapshot `wasAlreadyAborted`, call
`bootstrapController.abort()`, then return quietly only for the already-aborted
case. Otherwise log and publish the original error exactly as before.

- [ ] **Step 4: Run GREEN**

Run the DOM test file and expect all workspace lifecycle cases to pass.

### Task 3: Uncacheable runtime WASM validation

**Files:**
- Modify: `apps/native/__tests__/compositionRoot.architecture.test.ts`
- Modify: `turbo.json`

- [ ] **Step 1: Write failing Turbo architecture assertions**

Parse task definitions with `cache?: boolean`, `env?: string[]`, and
`dependsOn?: string[]`. Assert:

- `build:wasm` and `ensure:wasm` use `cache: false` and declare `RUSTFLAGS`;
- native `build:macos` and `build:ios` use `cache: false`;
- `web#dev` depends on `@repo/render-core#ensure:wasm` and not `build:wasm`.

- [ ] **Step 2: Run RED**

Run the native architecture test in macOS mode. Expected: FAIL because current
task definitions are cacheable, omit `RUSTFLAGS`, and web dev always builds.

- [ ] **Step 3: Update Turbo task definitions**

Add the asserted cache and environment settings and change the web dependency.
Do not remove fingerprint inputs/outputs.

- [ ] **Step 4: Run GREEN and dry-run verification**

Run native macOS/iOS tests. Run Turbo dry JSON for native build with two
different `RUSTFLAGS`; assert `resolvedTaskDefinition.cache` is false for ensure
and native build, `RUSTFLAGS` is declared, and its hash is visible as an input.

### Task 4: Full verification and one commit

**Files:**
- Modify after commit: `.superpowers/sdd/task-3-report.md` (ignored)

- [ ] Run focused AI/DOM/architecture tests.
- [ ] Run full native macOS and iOS suites plus native/product lint.
- [ ] Run the production bundle boundary gate because `DevAi.tsx` changed.
- [ ] Run real direct WASM build, native prepare fast path, Bash syntax, and
  `git diff --check`.
- [ ] Confirm no raw `useEffect`, no static Dev AI imports outside the dev
  module, and no `.private/glaze-ai` staged change.
- [ ] Stage only intended files and create exactly one commit:

Because repository `.gitignore` ignores `docs/`, explicitly force-add the two
approved workflow documents alongside the source and test files:

```text
git add -f docs/superpowers/specs/2026-07-19-dev-ai-wasm-runtime-safety-design.md
git add -f docs/superpowers/plans/2026-07-19-dev-ai-wasm-runtime-safety.md
```

```text
fix(build): close runtime lifecycle cache races
```

- [ ] Append RED/GREEN evidence and the final SHA to the ignored Task 3 report.
