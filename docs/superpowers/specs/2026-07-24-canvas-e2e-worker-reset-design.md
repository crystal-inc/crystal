# Canvas E2E Worker Reset Design

## Goal

Boot the Glaze editor once per WebdriverIO worker and restore a validated,
canonical editor state before every resettable canvas test. Tests keep calling
`app.openFixture(fixtureId)` and remain independently runnable, retryable, and
order-independent.

The first `openFixture` in a worker may use the existing picker and workspace
bootstrap. Later calls rebuild the fixture in the already-mounted editor. Broad
test-only editor APIs are out of scope; new fixture behavior will be added only
when a real test needs it.

## Lifecycle model

Resources have an explicit lifecycle:

| Scope | Resources | Policy |
| --- | --- | --- |
| Worker | driver session, application process, WebView, renderer engine | boot once |
| Test | scene contents, history, selection, editing, tools, viewport, ephemeral UI and session storage | reset before test actions |
| Canonical configuration | canvas accessibility and editor preferences required by the harness | restore baseline |
| External | OS clipboard, filesystem, native dialogs and permissions | explicit setup or isolated worker |
| Lifecycle behavior | reload, persistence, workspace lifecycle and page-topology mutations | isolated execution profile |

Every new mutable editor subsystem must either participate in reset, be
worker-immutable, or be classified as isolated-session behavior.

## Public test contract

The authoring API stays unchanged:

```ts
it("creates a rectangle", async () => {
  const { app, editor } = createHarness();
  await app.openFixture("single-rectangle");
  // test actions and assertions
});
```

`openFixture` is the setup and isolation boundary. It is deliberately explicit
inside the test body because the test owns its fixture choice. It also reruns
under Mocha test retries and works when a single spec or test is selected.

Failure artifacts are collected before any cleanup. The next call to
`openFixture` establishes its own baseline and never depends on teardown from a
previous test.

## Cold and cheap paths

The harness first looks for the in-editor E2E reset control:

- If it is absent, this is a cold start. The harness navigates/relaunches to the
  picker, uses the existing launcher, waits for the editor, and enables canvas
  accessibility.
- If it is present, the harness releases WebDriver input actions, asks the
  mounted editor to reset to the selected fixture, and waits for a newer
  successful reset generation.
- If cheap reset is unavailable, times out, reports failure, or fails
  validation, the harness performs one cold recovery. A second failure fails
  test setup loudly.

The control plane exists only in `MODE === "e2e"`. It is transported through
stable accessible controls because that works for both browser WebDriver and
Appium Mac2; the harness does not depend on arbitrary WebView script execution.
Controls live outside the canvas accessibility subtree.

## Reset protocol

Reset is one ordered protocol, not a collection of optional setters:

1. Release all driver keys and pointer buttons.
2. Increment reset generation, freeze new editor input, and cancel work owned
   by the previous generation.
3. Exit text editing, cancel active interactions/live previews, and wait for
   tracked editor tasks and the workspace action queue to become idle.
4. In one labeled workspace action, remove the canonical page's roots and invoke
   the deterministic fixture builder. Resettable fixtures must not add/remove
   pages; page-topology tests stay in the isolated-session profile until a
   canonical whole-page-graph reset participant is implemented.
5. Clear undo and redo after the reset action.
6. Restore transient stores: selection, editing, active tool/subtool, pending
   drop/create state, frame locks, AI mode, active page, viewport, local scene,
   presence, internal canvas clipboard, and registered local UI state.
7. Clear `sessionStorage`. Restore owned `editor:` local-storage keys to the
   canonical E2E baseline rather than clearing all application storage.
8. Wait for the action queue, renderer application acknowledgement, and canvas
   accessibility projection.
9. Validate reset invariants and publish `ready`.

Async operations that can mutate state after an `await` must capture the reset
generation or an `AbortSignal` and refuse to commit after that generation is
invalidated. A boolean `resetting` flag alone is insufficient.

## Reset status and validation

The app publishes a monotonic status:

```ts
type E2EResetStatus =
  | { state: "idle"; bootId: string; engineId: string; generation: number }
  | { state: "applying"; bootId: string; engineId: string; generation: number; fixtureId: E2EFixtureId }
  | { state: "ready"; bootId: string; engineId: string; generation: number; fixtureId: E2EFixtureId }
  | { state: "failed"; bootId: string; engineId: string; generation: number; fixtureId: E2EFixtureId; reason: string };
```

`ready` is published only when:

- no reset transaction or tracked action is pending;
- no stale generation may commit;
- scene contents match the requested fixture build;
- the workspace still has the canonical resettable page topology;
- selection, editing, tools, history and ephemeral overlays are at baseline;
- `sessionStorage` is empty;
- renderer changes have been acknowledged;
- the accessibility projection corresponds to the new scene.

The reset coordinator owns these checks. Tests do not receive private getters
for model assertions.

## Storage policy

There are currently no `sessionStorage` consumers, so the E2E reset initially
uses `window.sessionStorage.clear()`. When session-backed product behavior is
introduced, it must go through a namespaced adapter with `clearForReset`; the
harness contract remains unchanged.

The reset never calls `localStorage.clear()`. Editor-owned keys already use the
`editor:` namespace and are restored explicitly. App-wide state such as theme
is not silently erased. Tests whose subject is persistence or preferences run
in an isolated-session profile: they start from a reset baseline and may reload
within the same `it`.

## WDIO execution profiles

WDIO sequential spec groups are the worker-sharing primitive. Resettable editor
specs are emitted as a nested spec array so they run in one worker/browser
instance. Persistence, workspace lifecycle, import/export, performance and
native-shell specs remain separate groups.

`maxInstances: 1` remains appropriate for Mac2. Web concurrency can later use
multiple balanced shared-editor groups. Sharding operates on whole top-level
groups so it cannot split a shared worker lifecycle.

## Long-lived Yjs document

Cheap reset rebuilds the scene in the mounted `WorkspaceDoc`; it does not
delete IndexedDB or replace the React document context. Repeated delete/build
cycles can grow Yjs structural metadata, so acceptance includes 100/500/1000
reset measurements of encoded document size, heap, and reset latency.

If measured growth becomes material, recycle a worker after a bounded number of
resets. Replacing the document per test is not part of the initial design.

## Verification

The implementation is accepted only after:

- reset coordinator unit tests cover ordering, failure and idempotence;
- normal builds omit the E2E control plane;
- every spec remains runnable alone;
- Mocha retry reruns fixture setup;
- a dirty-state probe contaminates all covered state and the next test observes
  the canonical baseline;
- a failure in the middle of drag/edit/paste cannot leak to the next test;
- random-order and repeated runs remain deterministic;
- injected reset failure performs exactly one cold recovery;
- web and Mac2 use the same public lifecycle contract;
- reset telemetry records cold/cheap/recovery mode, generation, fixture and
  phase timings;
- long-run checks show stable boot and engine identities and bounded Yjs/heap
  growth.

Implementation proceeds in vertical slices. The first slice adds the reset
coordinator, accessible transport, cold/cheap routing, current canvas-state
participants, session-storage clearing, validation and recovery. Additional
feature-specific reset participants and fixtures are added with the tests that
need them.
