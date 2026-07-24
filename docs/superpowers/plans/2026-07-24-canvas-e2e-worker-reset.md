# Canvas E2E Worker Reset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Boot the editor once per WDIO worker and make every resettable test start from a validated fixture baseline through the existing `app.openFixture()` API.

**Architecture:** WDIO groups resettable specs into a shared worker. The first fixture uses the existing picker; later fixtures use an E2E-only accessible control backed by an app-side reset coordinator. The coordinator resets the mounted document and transient state, waits for the renderer acknowledgement, validates invariants, and reports a monotonic generation; the harness performs one cold recovery on failure.

**Tech Stack:** TypeScript, React 19, Zustand, Yjs, Vitest, Node test runner, WebdriverIO 9, Appium Mac2.

---

## File structure

- `packages/renderer/src/render-core/delta/deltaApplyRecovery.ts`: expose pending async delta work to the owning engine.
- `packages/renderer/src/render-core/RenderCoreCanvasEngine.ts`: awaitable settle that covers native IPC acknowledgement.
- `packages/renderer/src/interactions/InteractionTaskScope.ts`: generation, input freeze and tracked async interaction drain.
- `packages/renderer/src/interactions/InteractionLayer.ts`: reject new input while reset is active and track async handlers.
- `packages/renderer/src/interactions/handlers/ClipboardHandler.ts`: generation-guard paste/drop commits.
- `packages/renderer/__tests__/render-core/RenderCoreCanvasEngine.async.test.ts`: renderer acknowledgement regression tests.
- `packages/workspace/src/undo/Undo.ts`: public clear-all history operation.
- `packages/engine/src/scene/LocalScene.ts`: clear every ephemeral overlay owner without replacing the scene.
- `packages/client/product/src/features/editor/core/engine/currentCanvasEngine.ts`: mounted-engine reset port.
- `packages/client/product/src/features/editor/core/workspace/useCanvasEngine.ts`: publish/unpublish the reset port.
- `packages/client/product/src/features/editor/core/engine/presenceProvider.ts`: clear local/keyed transient presence.
- `packages/client/product/src/features/editor/core/workspace/useLiveEditSession.ts`: exported cancellation boundary.
- `packages/client/product/src/features/e2e-fixtures/resetCoordinator.ts`: ordered reset protocol, status and validation.
- `packages/client/product/src/features/e2e-fixtures/resetRegistry.ts`: local UI reset participants.
- `packages/client/product/src/features/e2e-fixtures/E2EResetControls.tsx`: E2E-only accessible buttons/status.
- `packages/client/product/src/features/editor/ui/editor/components/CanvasRoot.tsx`: lazy-mount controls only in E2E builds.
- `packages/client/product/src/features/e2e-fixtures/__tests__/resetCoordinator.test.ts`: coordinator RED/GREEN tests.
- `e2e/harness/core/lifecycle/reset.ts`: parse/wait for reset control state.
- `e2e/harness/core/lifecycle/app.ts`: cold/cheap/recovery routing.
- `e2e/__tests__/harness/core/lifecycle/reset.test.ts`: harness reset state-machine tests.
- `e2e/config/suites.ts`: resettable/isolated execution profiles and nested WDIO spec groups.
- `e2e/__tests__/config/suites.test.ts`: suite grouping and exclusion tests.

### Task 1: Async interaction generation and input freeze

- [ ] Add failing tests proving reset suspension rejects new pointer input, cancels the active interaction, invalidates the old generation and waits for already-started handler work.
- [ ] Add `InteractionTaskScope` with `capture()`, `isCurrent(token)`, `track(promise)`, `beginReset()` and `endReset()`.
- [ ] Change input handler terminal methods to return `void | Promise<void>` and have `InteractionLayer` track returned work.
- [ ] Make `ClipboardHandler` register paste/drop tasks and check its generation immediately before `state.commit`.
- [ ] Expose `beginReset()`/`endReset()` through `RenderCoreCanvasEngine`; `beginReset()` freezes, cancels and drains before app state is rebuilt.
- [ ] Run interaction, creation and clipboard tests.

### Task 2: Native-aware renderer settle

- [ ] Add a failing async-engine test proving `settleToFullApplied()` does not resolve before a pending `applyDeltas()` Promise.
- [ ] Run `pnpm --filter @repo/renderer test -- RenderCoreCanvasEngine.async.test.ts` and confirm the method is missing.
- [ ] Extend `DeltaRecoveryHost` with pending-work tracking and have `applyDeltaWithRecovery` register the Promise chain.
- [ ] Add `RenderCoreCanvasEngine.settleToFullApplied()` that drives to Full, awaits tracked delta applications, retries a late-error bulk when needed, and returns `false` on reload-required/non-draining state.
- [ ] Run the focused renderer tests and existing synchronous settle tests.

### Task 3: Reset primitives

- [ ] Add focused failing tests for clearing both undo stacks and all `LocalScene` owners.
- [ ] Add `Undo.clear()` using `manager.clear(true, true)`.
- [ ] Add `LocalScene.clear()` that invalidates all owner tokens, emits one change with affected IDs, and leaves the bound main graph intact.
- [ ] Export `cancelCurrentLiveEditSession()` and `clearLocalPresence()` through existing product-owned modules.
- [ ] Add a mounted canvas engine port exposing `beginReset()`, `endReset()`, `cancelActive()` and `settleApplied()`, and wire it in `useCanvasEngine`.
- [ ] Add a reset registry for component-local UI state; registration returns an unregister function and reset awaits all current participants.
- [ ] Run affected workspace, engine and product unit tests.

### Task 4: App-side reset coordinator

- [ ] Write failing coordinator tests for monotonic status, serialized resets, idempotent same-fixture rebuilds, ordered cancellation/model/transient/settle/accessibility/validate phases, guaranteed `endReset()` on success and failure, failure status, session-storage clearing and page-topology rejection.
- [ ] Implement an injectable coordinator core so tests use real ordering without mocking React.
- [ ] Implement the production reset adapter:
  - require one canonical page and mounted graph/doc/engine;
  - cancel interaction, live-edit and text-edit sessions;
  - reset selection, editing, tools, frame locks, AI mode, active page, viewport, local scene, presence and internal clipboard;
  - restore canonical active subtools and pending drop/create state;
  - run registered local UI reset participants;
  - wait for the workspace action queue to be idle before the rebuild and again after reset/history cleanup;
  - rebuild the fixture through `runWorkspaceAction`;
  - clear undo/redo and `sessionStorage`;
  - restore the owned `editor:` local-storage baseline without clearing app-wide state;
  - await renderer application and the accessibility projection before validating the baseline and publishing `ready`.
- [ ] Wrap the frozen interval in `try/finally` so `engine.endReset()` always runs, including model, renderer, accessibility and validation failures.
- [ ] Ensure concurrent button clicks serialize and only the latest requested generation publishes terminal status.
- [ ] Record per-phase timings and terminal reset mode in the reset report.
- [ ] Run focused product tests and typecheck.

### Task 5: Accessible E2E transport

- [ ] Write a failing DOM test asserting one reset button per fixture and an accessible status containing state, boot ID, engine ID, generation, fixture and timings.
- [ ] Implement `E2EResetControls` with stable labels `Reset E2E fixture: <id>` and a machine-parseable accessible status. Boot ID is stable for the module/app lifetime; engine ID changes only when `useCanvasEngine` publishes a different mounted engine.
- [ ] Lazy-load the controls next to `CanvasBackendDiagnostic` only when `import.meta.env.MODE === "e2e"`.
- [ ] Extend the production-bundle boundary test so normal bundles cannot contain reset labels/module code.
- [ ] Run DOM and production-bundle tests.

### Task 6: Harness cold/cheap/recovery state machine

- [ ] Write failing pure harness tests covering control absent → cold, control ready → cheap, cheap failure → one cold recovery, and no second recovery.
- [ ] Add reset labels/status parser and generation wait in `e2e/harness/core/lifecycle/reset.ts`.
- [ ] Update `createApp().openFixture()`:
  - look for the in-editor reset control without waiting the full normal timeout;
  - call WebDriver `releaseActions` before cheap reset;
  - click the fixture reset button and wait for a newer ready generation;
  - fall back once through `prepareFixturePicker` and the existing launcher;
  - keep renderer/accessibility readiness checks on both paths.
- [ ] Publish the last lifecycle report (`cold | cheap | recovery`, boot/engine IDs, generation, fixture and phase timings) to the failure-artifact state consumed by `afterTest`.
- [ ] Run E2E harness unit tests and `e2e` typecheck.

### Task 7: Worker grouping and isolation profiles

- [ ] Write failing suite tests proving resettable editor specs form one nested WDIO group and persistence/preferences/workspaces/import-export/performance/native-shell remain outside it.
- [ ] Add explicit execution-profile data to `suites.ts`; do not infer lifecycle from filenames at runtime.
- [ ] Change suite output types to WDIO nested spec entries while preserving target eligibility and composed-suite coverage.
- [ ] Keep single-spec CLI behavior unchanged.
- [ ] Run suite unit tests and typecheck.

### Task 8: End-to-end isolation probe and verification

- [ ] Add two ordered E2E probe tests: the first dirties covered state, the second opens the same fixture and observes baseline through public accessibility oracles.
- [ ] Add targeted probes for retry, random order, and a failure in the middle of drag, editing and delayed paste.
- [ ] Run web smoke twice and a focused `--repeat` run; capture cold/cheap timing and confirm only one boot identity.
- [ ] Run the same lifecycle contract on Mac2 when a current native app artifact is available; otherwise record that environmental verification as explicitly pending rather than claiming parity.
- [ ] Run 100/500/1000 in-app resets and record encoded Yjs size, heap where supported, and reset p50/p95; define a bounded worker lifetime if growth is material.
- [ ] Run product, renderer, workspace and E2E unit suites, typechecks, lint for touched packages, `git diff --check`, and production-bundle boundary checks.
- [ ] Review the final diff for accidental public test APIs, raw selectors and normal-build E2E code.
- [ ] Commit the implementation in cohesive conventional commits.
