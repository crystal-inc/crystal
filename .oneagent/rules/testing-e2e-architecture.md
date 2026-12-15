---
name: "e2e architecture"
description: "Architecture and API docs for e2e"
globs: "testing/e2e/**"
applyTo: "testing/e2e/**"
paths:
  - "testing/e2e/**"
---

# Crystal E2E

The E2E workspace owns the product-level test runner, its public CLI, the
cross-platform harness, and generated failure artifacts. Product fixtures live
in `packages/client/product` because they prepare the same editor used by the
web and native hosts.

Web and macOS are runnable today. iOS and Android remain typed extension
points; their definitions do not imply a working local driver or build.

## Running tests

Run public commands from the repository root:

```sh
pnpm e2e:web
pnpm e2e:macos
```

The default selection is `full`. The current public suite tree is:

```text
full
├── editor
│   ├── components
│   ├── creation
│   │   └── smoke
│   └── tokens
├── renderer
├── auth
└── teams
```

Select a suite, a spec, or a Mocha test name:

```sh
pnpm e2e:web --suite smoke
pnpm e2e:macos --suite smoke
pnpm e2e:web --suite components
pnpm e2e:web --suite creation
pnpm e2e:web --spec specs/editor/components/instance-property-overrides/instance-property-overrides.propagation.e2e.ts
pnpm e2e:web --spec specs/editor/creation/create-frame.e2e.ts
pnpm e2e:web --spec specs/editor/creation/frame-held-capture.e2e.ts
pnpm e2e:web --suite creation --grep "Rectangle"
```

`smoke` runs the dedicated two-case Frame sticky-size creation contract: a
fresh-session 100 × 100 click and a remembered preset after deselection.
`creation`, `editor`, and `full` run seven cross-target shape/container specs,
plus the held-frame capture journey, for eight shape/container spec files. That
journey drives a real held pointer and samples canvas pixels, so it is
registered for `web-chromium` and `macos-embedded`, the two profiles that
observe the document itself, and not for `macos-mac2`, whose accessibility
bridge does not reliably report a web control's own geometry.

`--suite` without a value opens the interactive nested checkbox selector:

```sh
pnpm e2e:web --suite
pnpm e2e:macos --suite
```

Selecting a parent selects its descendants. Use `--help` for the complete
target-specific command:

```sh
pnpm e2e:web --help
pnpm e2e:macos --help
```

The public CLI builds once and then runs every non-empty automation profile in
order. `--no-build` reuses the existing artifact after validating that it
exists:

```sh
pnpm e2e:web --no-build --suite creation
pnpm e2e:macos --no-build --suite creation
```

macOS normally chooses the profile that owns each spec. A focused diagnostic
run can force one profile:

```sh
pnpm e2e:macos --profile embedded
pnpm e2e:macos --profile mac2
```

The native E2E build uses a persistent application profile of its current Git
worktree (`com.crystal.design.dev.w<digest>`), independent of the slot
`native:dev` happens to run on.
It is built through the native lifecycle script using the normal optimized
Tauri/Cargo release profile plus the explicit `e2e-runtime` instrumentation and
E2E capability overlay. Its WebView is still incognito, so browser storage
starts clean without a second native application-data override. The signed app
is stored outside the worktree at
`$TMPDIR/crystal-e2e-app-bundles/<digest>/Crystal.app`; the harness resolves and
validates that exact artifact before launch.

`embedded` drives the application's WebView and can use the test-build native
pointer plugin. `mac2` drives the outer application through Appium Mac2. A spec
is assigned to one or both profiles by the execution plan; profiles are run
sequentially against the same built application.

### Running embedded tests in the background

By default an `embedded` run activates the app and brings its window to the
front, as a person would open it, so it takes the keyboard focus while it
runs. To keep working meanwhile, opt in to background mode:

```sh
CRYSTAL_E2E_BACKGROUND=1 pnpm e2e:macos --profile embedded
```

The app then stays behind your windows, out of the Dock and the app switcher,
and ignores your clicks. The test's own pointer, key and modifier events are
dispatched to its window in process, Cmd+C/V/X go straight to the WebView's
edit actions, and animation frames keep running while the window is covered.
`mac2` ignores the variable: it drives system UI and keeps its foreground
launch. Adding `CRYSTAL_E2E_VOLATILE_SESSION=1` in background mode keeps the
signed-in session and local library identity in memory instead of the
Keychain, so the run never touches it; the app build accepts that only for a
worktree development identifier (`com.crystal.design.dev.w…`).

### Which macOS profile a spec belongs to

The two are not two ways of doing the same thing. They differ in **what they can
see** and in **what they can reach**, and those two facts decide everything:

|                  | `macos-embedded`                                        | `macos-mac2`                                                                                                                         |
| ---------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| what it observes | the **DOM**, exactly as the web target does             | the **native accessibility tree**                                                                                                    |
| how it points    | the native pointer plugin: real events into the WebView | Appium `macos:` commands against the app                                                                                             |
| can also do      | -                                                       | native menus, window management, native dialogs, the system clipboard, deep links, permission prompts, file import, image comparison |

So, in order:

1. **The subject is macOS integration**: a native menu, a window, a save panel,
   the system clipboard, a deep link, a permission prompt → **mac2**, because
   nothing else can reach them.
2. **The test compares images or imports a file** → **mac2**; `embedded`
   registers no visual or file adapter, so those capabilities are absent there,
   not merely untested.
3. **Everything else** → **embedded**. Its observation is the document itself,
   so an assertion means the same thing it means on web, while its input is
   genuinely native, which is the combination that tells you the product works
   under real macOS input without also testing the accessibility bridge.

That last point is not theoretical. The bridge does not always report a web
control's own geometry: measured on this app, a 32pt toolbar button reported
174pt because an ancestor carried a CSS transform, and every control in that
subtree was described at the untransformed position. A spec that depends on
precise in-page geometry is on the wrong profile if it is on `mac2`.

**Where the current assignment diverges.** The older component-override and
text specs run on `web-chromium` + `macos-mac2`, though by the rule above most
belong on `embedded`. They predate the rule and should move deliberately. The
new descendant-editing component flow already follows the rule and runs on
`web-chromium` + `macos-embedded`.

At the workspace level:

- the suite exercises the shared product in `packages/client/product` through independent web and
  native composition roots, and may also cover `apps/server` (which lives in the private
  `crystal-server` submodule, with `apps/server` a symlink into `.private/crystal-server`, so
  server-backed scenarios require access to that repository) rather than belonging to one app;
- it is a test subsystem, not a deployable product application;
- Appium, WebdriverIO, computer-vision, and artifact dependencies stay isolated;
- pnpm and Turborepo can treat it as a real workspace and task-graph node;
- the whole subsystem can be extracted later if a separate repository ever becomes useful.

## Auth stack

Any run whose specs use the E2E account needs a signed-in application, so `pnpm e2e:web`
and `pnpm e2e:macos` each raise one isolated, throwaway server stack in the launcher's
`onPrepare` (one per profile run on macOS):
its own Postgres, Redis, MinIO and Mailpit containers on random host ports (via
`testcontainers`), and the real production API server process in front of them, bound to
loopback only on `CRYSTAL_E2E_API_PORT` (default `3021`). This is why the target needs
Docker running locally. The stack is never the shared `apps/server/docker-compose.yml`
project (that one runs under a fixed name other worktrees keep live data in), and it is
torn down in `onComplete`, pass or fail, so containers and the server process never outlive
a run.

The stack enables the unified agent's real `/rpc/agent/*` route and turn worker.
`composeServerEnv` sets `AGENT_WORKER_ENABLED=true`,
`AGENT_E2E_SCRIPTED_MODEL=true` and `CRYSTAL_AGENT_LOOK=false`. It also provisions the loopback document tenant;
the web build enables local document sync when the agent spec is selected. The
deterministic `crystal:e2e:scripted` model
streams an `edit` tool call and a final answer through the normal agent service,
document command path and event stream; it needs no external model credentials,
renderer or device. The server rejects `AGENT_E2E_SCRIPTED_MODEL=true` unless
`BIND_ADDRESS=127.0.0.1`, which this stack sets. These runs still use the real
session, document membership and stream liveness checks.

The run's test account is created the way a person creates one: `POST
/auth/password/register` (email + display name, no password), a real confirmation mail
collected from the stack's own Mailpit, then `POST /auth/password/confirm` with a token
pulled from that mail and a freshly generated password. Nothing here is written to the
repo: the account's email and password exist only in this run's processes.
Provisioning also completes optional onboarding through the real account API,
then signs that provisioning session out. This is account preparation, not a
local bypass: completion stays on the server across scene resets and app
restarts. Editor specs do not replay onboarding; every isolated run still gets
its own account and database.

The application page then signs **itself** in: `signInPage` drives the built page to call
`fetch('/auth/password/sign-in', …)` and `fetch('/auth/session', …)` from the page's own
origin, so the browser stores the real HttpOnly session cookie through its normal cookie
jar before any spec runs. **There is no login bypass**: no flag, header, or route accepts
anything other than this real session. A test-only shortcut would leave a code path in the
shipped server that skips the same checks a stolen credential would skip, so the sign-in a
spec observes has to be the one a real user gets.

`specEntriesNeedE2EAccount` starts the auth stack only when a selected spec is
served by the static E2E server. Each such spec uses the same real sign-in path
as a user.

### The packaged macOS app

The `macos` build bakes the same `VITE_API_URL` as web, and the stack admits the app's
`tauri://localhost` origin through `AUTH_NATIVE_ORIGINS`. There the session is a BEARER
session: sign-in answers with tokens in the response body, and the product keeps the refresh
token in the macOS Keychain through its host. A `fetch` from the harness could not put it
there, so the macOS profiles sign in through the **product's own** sign-in instead: the E2E
build mounts an auth bridge beside the auth boundary (`E2EAuthBridge`, E2E builds only), and
the harness fills its credentials field and presses its sign-in control through the native
page runtime (`harness/core/lifecycle/productAuth.ts`). The same bridge refreshes and signs
out, which is how a spec checks the session: through the product, never a raw request. The
tauri configurations set no CSP (`csp: null`), so nothing in the webview blocks the requests
to `http://localhost:3021` or the realtime websocket.

The E2E app runs under the worktree's persistent identifier, so its Keychain entry lives in
the developer's login Keychain. A run therefore empties it before the app first launches, signs out
through the product when a worker ends (the app's own `clear_refresh_token`), and empties it
again in `onComplete` as the backstop for a crashed app or a killed worker
(`config/nativeKeychain.ts`, `/usr/bin/security`). A run never leaves a session behind.

## Test lifecycle

Resettable specs share one application boot per WDIO worker. Every independently
reported `it(...)` prepares its own scenario before acting:

```ts
const harness = createHarness();

await harness.app.prepareScenario('empty');
```

Preparation has three paths:

- **cold**: open the single `E2E workspace`, wait for the expected renderer,
  and enter the editor;
- **cheap**: keep the application and engine alive, clear mutable state, and
  rebuild the requested scenario;
- **recovery**: return through the visible launcher when a cheap reset can no
  longer be trusted.

The cheap reset clears the scene, selection, transient editor state,
`sessionStorage`, and then applies the requested scenario. The reset status
contains a monotonically increasing generation plus boot, engine, scenario,
viewport, and timing data. The harness waits for that acknowledged status, so a
test never continues after merely clicking the reset control.

One failed `it(...)` is reported as that test's failure. Later `it(...)` cases
still run and prepare their own clean scenario. A multi-step behavior that must
preserve state can remain inside one `it(...)`; a `describe(...)` alone does not
disable per-test preparation.

## Workspace and scenarios

There is one deterministic product workspace:

```text
E2E workspace
```

Scenarios are named scene preconditions inside that workspace. The current
catalog contains only:

```text
empty
text-properties
component-instance-property-overrides
selection-transforms
```

`component-instance-property-overrides` prepares one component set with
`Default` and `Compact` variants plus three instances. Corresponding `Content`
and nested `Caption` layers share stable logical identities across the variants,
so the same scenario covers appearance propagation, descendant editing,
variant switching, and direct/subtree/root reset. The caption sits in the upper
band of each card so rendering probes can distinguish text from the background.
Add a scenario only when a maintained test needs prepared scene data. Do not
create a second workspace for every case, and do not add fixture UI that
performs actions a user should perform through the real toolbar, canvas,
properties panel, keyboard, or pointer.

To add a prepared scene:

1. extend `E2EScenarioId` in both
   `packages/client/product/src/features/e2e-fixtures/scenarioCatalog.ts` and
   `testing/e2e/harness/core/lifecycle/scenario.ts`;
2. add one builder to `E2E_SCENARIOS`;
3. call `harness.app.prepareScenario("<id>")` in the owning spec;
4. cover the positive catalog and reset behavior in framework/product tests.

Builders add only scene data. The reset coordinator owns shared cleanup.

### Opening a scenario by hand

The same fixture the suite drives can be opened in a browser, which is how you
see what a failing pixel assertion is actually looking at:

```sh
pnpm --filter web exec vite --mode e2e
```

Then `Open E2E workspace`, followed by the `Prepare E2E scenario: <id>` control.
The controls are ordinary accessible buttons, so anything the harness can do is
reachable by clicking.

The mode matters and the flag has to reach Vite. `pnpm --filter web dev -- --mode
e2e` does NOT pass it through: the app boots with `VITE_E2E` false and no
scenario controls appear at all.

Rendering behaviour additionally depends on a built WASM artifact, so a
render-core change is invisible here until `pnpm --filter @repo/render-core
build:wasm` has run.

## Exact viewport preconditions

Creation tests verify behavior at exact pan, zoom, and application dimensions.
They can prepare the viewport atomically with the scenario:

```ts
await harness.app.prepareScenario('empty', {
  viewport: { x: 275, y: -140, scale: 20 },
});
```

This narrow test-build control is a precondition, not the user behavior under
test. Tests that verify zooming or panning must still use the real product
gesture or control. The acknowledged reset status includes the exact viewport,
so the spec does not race the editor store.

Application dimensions come from the running browsing context's
`innerWidth/innerHeight`. Requested outer window dimensions are never assumed
to equal the usable application viewport.

## Test catalogue

Every test and the product rule it holds is listed in
[`specs/README.md`](specs/README.md), in plain language. A new `it(...)` gets a
line there: the list is what makes the suite reviewable as logic rather than as
code.

## Authoring rules

Product specs live under `testing/e2e/specs`. Framework tests live under
`testing/e2e/__tests__`.

Keep product files grouped by domain:

```text
specs/
└── editor/
    ├── components/
    │   └── instance-property-overrides/
    │       └── instance-property-overrides.propagation.e2e.ts
    └── creation/
        ├── _runShapeCreationScenario.ts
        ├── creation.contracts.ts
        ├── create-ellipse.e2e.ts
        ├── create-frame.e2e.ts
        ├── create-polygon.e2e.ts
        ├── create-rectangle.e2e.ts
        ├── create-section.e2e.ts
        ├── create-slice.e2e.ts
        ├── create-star.e2e.ts
        ├── frame-held-capture.e2e.ts
        └── native-pointer.*.gate.e2e.ts
```

Use `createHarness()` and observable product surfaces:

```ts
const harness = createHarness();

await harness.app.prepareScenario('empty');
await harness.editor.selectTool('rectangle');
await harness.editor.clickCanvas({ x: 640, y: 360 });
await harness.editor.waitForSelectedNames(['Rectangle']);

expect(
  await harness.editor.property('Width').then((control) => control.value()),
).toBe('100');
```

The harness provides physical input, accessible lookup, waits, lifecycle,
window management, and failure evidence. It must not expose semantic commands
such as “create node”, “select node”, or “set node bounds”.

One exception is worth knowing when a spec reads oddly on macOS. On the Mac2
profile a control that only needs ACTIVATING is clicked by NAME through the
accessibility bridge rather than by a synthesized point, because the bridge does
not always report a web control's own geometry. Four kinds of control cannot be
reached that way, and the harness step says which it is: one that must hold
KEYBOARD FOCUS afterwards; a MENU ITEM, which the bridge does not activate by
name; a control that OPENS A MENU and must dispatch the pointer event before its
portalled options can be found; or a control whose handler REQUIRES A POINTER
EVENT even though the native accessibility action reports success.

The same rule governs scrolling: only a scroll container the caller NAMES is ever
scrolled. Web asks the DOM control to scroll into view. Mac2 sends the same
deterministic request through the native page runtime because XCTest accepts a
wheel gesture against the WebKit accessibility group without moving the DOM
scroll region. The pointer click remains real; only its visibility precondition
is established through the page runtime.

A text field can be fully covered by its idle value overlay while remaining
keyboard-editable. On embedded macOS, focus-only activation then uses native
Option-Tab (or Option-Shift-Tab) and observes the exact input after every key,
with at most one tab-order cycle. It never types before focus is confirmed or
uses a DOM focus write to bypass the interaction. Ordinary and modifier clicks
still require a reachable pointer target.

Prefer:

- visible toolbar, canvas, properties-panel, keyboard, and pointer actions;
- accessible names and standard element state for observations;
- waits for observable state instead of fixed sleeps;
- one `it(...)` per independently reportable behavior;
- a case matrix inside one `it(...)` when all cases share one contract and
  should report their individual labels together;
- explicit TODO comments for intentionally deferred contract coverage.

An explicit-only gate may use lower-level execution to verify infrastructure
delivery, but it is not selected by `full`, `editor`, or `creation`.

## Adding tests and suites

Add a new creation behavior beside the existing creation specs. Add a new
node type to the immutable contract catalog and reuse the same scenario runner
when its behavior matches existing types.

Create a new public suite only together with its first maintained product spec.
Register it in `config/suites.ts` and in `cli/suiteTree.ts`. Suite membership
comes from the explicit catalog and directory ownership, not from dynamically
turning every folder into public CLI.

The runner keeps one worker (`maxInstances: 1`) for resettable specs so the
application boots once. WDIO/Mocha still reports each `it(...)` independently.

## Failure evidence

Generated artifacts live under `testing/e2e/artifacts` and are gitignored. A failed
attempt records the target/profile identity, action trace, lifecycle trace,
renderer state, WebDriver logs, screenshot evidence where supported, and a
manifest that links the files.

Native video capture is opt-in through the CLI/config flag intended for
diagnostic runs. Temporary development logs should be removed before commit;
stable failure evidence belongs in the collector.

## Framework verification

```sh
pnpm e2e:check
```

This runs the E2E TypeScript check and internal framework tests. Product E2E
runs are separate because they build and launch real applications.

### Teams maintained actor and transport fixtures

Teams scenarios use real signup/password/confirmation and invitation UI with per-run Mailpit delivery. Concurrent browsers own separate cookie profiles. Same-profile account transitions intentionally retain IndexedDB/outbox; cleanup never clears storage between logout and login. Native embedded/Mac2 use the isolated paired web/native artifacts and exact bundle identity.

Only concretely selected `pending-origins.e2e.ts` or `native-links.e2e.ts` opts the auth stack into `documentTransportFaultProxy`. The public API origin stays baked into both artifacts; an owned ephemeral inner listener changes only the transport PORT. HTTP raw headers (including duplicate cookies/public Host), streams and WS frames pass unchanged. The fault requires one observed real hello socket after positive editor acquisition. It closes both selected writer ends, refuses the same credential's upgrades and fails only selected document publication endpoints, preserving auth/catalog/transfer and other/new credentials. Exact bounded activate/status/restore leases live on a separate loopback control listener with a fresh runner-env capability; it is never supplied to page code or the backend. Stack stop/failure closes owned sockets/child/listeners and restores only its own environment values. Missing or ambiguous selectors refuse; credential rotation or escaped delivery is fixture failure, not pending-proof.

Real proxy validation: `CRYSTAL_E2E_STACK_TEST=1 pnpm --filter e2e exec tsx --test __tests__/services/authStack/stack.integration.test.ts`. The ordinary unit suite skips the existing opt-in Docker cases explicitly; socket/HTTP/credential/capability regressions run normally. Their pass is infrastructure evidence; actual actor UI, frozen bytes/FIFO/original origin, real SID transition and canonical assertions remain mandatory in the maintained specs.

The `teams` suite has five shared web/embedded domain specs, web-only provider
and pending-origin specs, and one macos-mac2 copied-link spec. The local OIDC
fixture has no identity until the actually SMTP-confirmed per-run setup account
is bound once. Select immutable `same-origin` or `same-origin-allow-popups` with
`CRYSTAL_E2E_LOCAL_OIDC_COOP`; absent options preserve the existing password and
non-Teams defaults. External provider credentials are excluded.

For the selected native fixture only, `nativeProvider` AND `localOidc` enable the
owned native HTML handoff hook. Its harmless inline-script enforcement preflight
must succeed before native provider activation. An actual HttpOnly nonce/verifier
HMAC tuple owns a single30-second lease. Effective script directives are tightened
before original upstream headers/body reach Chrome; other headers, duplicate
cookies, status and streaming bytes are preserved. Expired, consumed and retired
owned tuples remain denied until their exact isolated Chrome is confirmed closed
or the proxy stops. Foreign/default requests retain ordinary behavior. The real
Open Crystal anchor is never clicked in Chrome; future native dispatch must target
only the independently verified worktree E2E bundle and current native attempt.

Web runs cover read-only invariance (gestures, Undo, plugins, agent) and
same-profile publication under a new session. Not covered yet: target-link
publication, exact history preservation across transfer and trash, both native
profiles, and the native picker/plugin and provider-return scenarios. Native
capture and transport have Node tests, which do not exercise those UI journeys.

To check the framework without Docker or launching an app, run
`CRYSTAL_E2E_STACK_TEST=0 pnpm e2e:check`: TypeScript and Node unit tests only.
