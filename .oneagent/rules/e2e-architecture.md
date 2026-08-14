---
name: 'e2e architecture'
description: 'Architecture and API docs for e2e'
globs: 'e2e/**, apps/web/e2e/slice-region-export.spec.ts'
applyTo: 'e2e/**, apps/web/e2e/slice-region-export.spec.ts'
---

# Glaze E2E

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
└── editor
    ├── components
    └── creation
        └── smoke
```

Select a suite, a spec, or a Mocha test name:

```sh
pnpm e2e:web --suite smoke
pnpm e2e:macos --suite smoke
pnpm e2e:web --suite components
pnpm e2e:web --suite creation
pnpm e2e:web --spec specs/editor/components/instance-property-overrides/instance-property-overrides.propagation.e2e.ts
pnpm e2e:web --spec specs/editor/creation/create-frame.e2e.ts
pnpm e2e:web --suite creation --grep "Rectangle"
```

`smoke` runs the complete 12-case Frame creation contract. It reduces the
number of node types, not the behavioral matrix for the selected node type.
`creation`, `editor`, and `full` run all seven shape and container specs.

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

`embedded` drives the application's WebView and can use the test-build native
pointer plugin. `mac2` drives the outer application through Appium Mac2. A spec
is assigned to one or both profiles by the execution plan; profiles are run
sequentially against the same built application.

### Which macOS profile a spec belongs to

The two are not two ways of doing the same thing. They differ in **what they can
see** and in **what they can reach**, and those two facts decide everything:

|                  | `macos-embedded`                                         | `macos-mac2`                                                                                                                         |
| ---------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| what it observes | the **DOM**, exactly as the web target does              | the **native accessibility tree**                                                                                                    |
| how it points    | the native pointer plugin — real events into the WebView | Appium `macos:` commands against the app                                                                                             |
| can also do      | —                                                        | native menus, window management, native dialogs, the system clipboard, deep links, permission prompts, file import, image comparison |

So, in order:

1. **The subject is macOS integration** — a native menu, a window, a save panel,
   the system clipboard, a deep link, a permission prompt → **mac2**, because
   nothing else can reach them.
2. **The test compares images or imports a file** → **mac2**; `embedded`
   registers no visual or file adapter, so those capabilities are absent there,
   not merely untested.
3. **Everything else** → **embedded**. Its observation is the document itself,
   so an assertion means the same thing it means on web, while its input is
   genuinely native — which is the combination that tells you the product works
   under real macOS input without also testing the accessibility bridge.

That last point is not theoretical. The bridge does not always report a web
control's own geometry: measured on this app, a 32pt toolbar button reported
174pt because an ancestor carried a CSS transform, and every control in that
subtree was described at the untransformed position. A spec that depends on
precise in-page geometry is on the wrong profile if it is on `mac2`.

**Where the current assignment diverges.** The component-override and text specs
run on `web-chromium` + `macos-mac2` and never on `embedded`, though by the rule
above most of them belong on `embedded` — their subject is the document. They
predate the rule. Moving them is a real change (a different input path, a
different runtime), so it is a decision to take deliberately rather than a
cleanup to slip in.

At the workspace level:

- the suite exercises the shared product in `packages/client/product` through independent web and
  native composition roots, and may also cover `apps/server` — which lives in the private
  `glaze-server` submodule, with `apps/server` a symlink into `.private/glaze-server`, so
  server-backed scenarios require access to that repository — rather than belonging to one app;
- it is a test subsystem, not a deployable product application;
- Appium, WebdriverIO, computer-vision, and artifact dependencies stay isolated;
- pnpm and Turborepo can treat it as a real workspace and task-graph node;
- the whole subsystem can be extracted later if a separate repository ever becomes useful.

## Test lifecycle

Resettable specs share one application boot per WDIO worker. Every independently
reported `it(...)` prepares its own scenario before acting:

```ts
const harness = createHarness();

await harness.app.prepareScenario('empty');
```

Preparation has three paths:

- **cold** — open the single `E2E workspace`, wait for the expected renderer,
  and enter the editor;
- **cheap** — keep the application and engine alive, clear mutable state, and
  rebuild the requested scenario;
- **recovery** — return through the visible launcher when a cheap reset can no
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
slice-region-export
```

`component-instance-property-overrides` prepares a main component and three
instances with distinct, observable appearance collections for the component
override propagation contracts. The component also carries a caption, because
which path paints an instance is decided by how many instances share it and only
one of those paths used to draw text — it sits in the upper band of the card, so
a new case sampling the centre is unaffected and one sampling the top is not. Add a scenario only when a maintained test
needs prepared scene data. Do not create a second workspace for every case,
and do not add fixture UI that performs actions a user should perform through
the real toolbar, canvas, properties panel, keyboard, or pointer.

To add a prepared scene:

1. extend `E2EScenarioId` in both
   `packages/client/product/src/features/e2e-fixtures/scenarioCatalog.ts` and
   `e2e/harness/core/lifecycle/scenario.ts`;
2. add one builder to `E2E_SCENARIOS`;
3. call `harness.app.prepareScenario("<id>")` in the owning spec;
4. cover the positive catalog and reset behavior in framework/product tests.

Builders add only scene data. The reset coordinator owns shared cleanup.

### App-specific browser export gate

`apps/web/e2e/slice-region-export.spec.ts` is the narrow exception to shared
harness ownership. Browser download events and downloaded bytes are exposed by
Playwright at the app boundary, but the cross-platform harness has no download
observation interface. This spec therefore uses the same accessible E2E
workspace/scenario controls directly, then verifies the real browser download
and calls the renderer debug readback only to prove the WASM renderer survived.
Direct scenario setup and the minimum editor actions needed to select the Slice,
open Export, and trigger the browser download are allowed here solely as
preconditions for observing the downloaded file and renderer survival. Do not
assert those editor actions through this exception: reusable editor behavior
remains owned by the shared harness. Do not widen the harness solely for a
browser-only file download capability.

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
e2e` does NOT pass it through — the app boots with `VITE_E2E` false and no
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
line there — the list is what makes the suite reviewable as logic rather than as
code.

## Authoring rules

Product specs live under `e2e/specs`. Framework tests live under
`e2e/__tests__`.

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
  await harness.editor.property('W').then((control) => control.value()),
).toBe('100');
```

The harness provides physical input, accessible lookup, waits, lifecycle,
window management, and failure evidence. It must not expose semantic commands
such as “create node”, “select node”, or “set node bounds”.

One exception is worth knowing when a spec reads oddly on macOS. On the Mac2
profile a control that only needs ACTIVATING is clicked by NAME through the
accessibility bridge rather than by a synthesized point, because the bridge does
not always report a web control's own geometry. Two kinds of control cannot be
reached that way, and the harness step says which it is: one that must hold
KEYBOARD FOCUS afterwards, because naming activates a web input without focusing
it; and a MENU ITEM, which the bridge does not activate by name at all — the menu
stays open and nothing fires.

The same rule governs scrolling: only a scroll container the caller NAMES is ever
scrolled toward, because a wheel event is dispatched at a point, and one aimed
anywhere else lands on the document and moves the scene the test is about to
measure.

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

Generated artifacts live under `e2e/artifacts` and are gitignored. A failed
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
