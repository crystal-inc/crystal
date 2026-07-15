# Cross-platform E2E and canvas accessibility design

**Status:** approved design, pre-implementation

**Date:** 2026-07-15

**Initial targets:** web/Chromium/WASM and packaged macOS/Metal

**Future targets:** iOS and Android; Windows intentionally deferred

## 1. Executive decision

Glaze will keep one permanent E2E subsystem in the application repository under a root-level
`/e2e` private pnpm workspace.

The automation spine will be:

- WebdriverIO with TypeScript as the runner and authoring environment;
- browser WebDriver for the web target;
- WebdriverIO through Appium Mac2 for packaged macOS;
- Appium XCUITest and UiAutomator2 when iOS and Android targets are added;
- W3C pointer, touch, wheel, and keyboard actions for user input;
- a product accessibility projection for locating canvas objects;
- renderer-specific visual assertions for canvas output.

Canvas objects will be exposed through one product-owned spatial accessibility mirror inspired by
Figma. The mirror is an accessibility feature, not an E2E hook. E2E consumes the same browser or
operating-system accessibility tree available to assistive technology.

There is exactly one canvas detection contract: accessible name inside the canvas accessibility
root. There are no coordinate, OCR, template-matching, DOM-id, or internal-scene locator fallbacks.

The first implementation is a vertical proof, not a full suite. It will build the tool and run one
shared `select + drag` test on web/WASM and macOS/Metal.

## 2. Goals

The permanent design must:

1. Exercise the product through the same hit-testing, input, and visible behavior as a person.
2. Share most scenarios between web and native hosts.
3. Permit a small typed `if` for a local platform difference.
4. Permit a separate platform-specific spec when the feature is genuinely different.
5. Test canvas behavior and renderer output as first-class product surfaces.
6. Support future native-only capabilities such as permissions, notifications, menus, windows,
   deep links, clipboard, and filesystem UI.
7. Run locally without recurring fees today.
8. Scale later to paid device farms without rewriting test scenarios.
9. Keep general application E2E independent from editor-only canvas facilities.
10. Produce useful failure evidence rather than only a failed assertion.
11. Preserve a small, predictable authoring API with autocomplete.
12. Keep the accessibility implementation useful to real users and independent from tests.

## 3. Explicit non-goals for the first milestone

The first milestone will not:

- create a comprehensive E2E suite;
- cover every editor action or every node type in end-to-end tests;
- add iOS, Android, or Windows execution;
- add device-farm or hosted CI execution;
- run expensive native tests on every commit or every few minutes;
- add computer vision as a locator;
- build a custom runner, WebDriver implementation, or Appium replacement;
- expose test-only commands that create, move, rotate, resize, or select objects;
- freeze a large public harness API before the vertical proof succeeds;
- retain permanent architecture for the temporary Pixi renderer.

## 4. Product and team constraints

- Glaze is developed by a small team with close communication.
- Intentionally failing tests for future desired behavior are allowed when the suite expands.
- Current production renderer targets are macOS/Metal and web/WASM.
- The product is expected to evolve around `host`, `web`, and `native` boundaries.
- iOS and Android are planned. Windows is plausible but has no current product target.
- The application has not shipped. The implementation adopts only the final representation and
  deliberately includes no migrations, compatibility shims, deprecated aliases, dual read/write
  paths, or legacy fixture formats; stale local development data may be reset.
- Native test execution is initially intentional and local because it consumes scarce machine and
  simulator resources.
- Paid farms and hosted macOS runners are deferred until the product can justify their cost.
- Focused tests may use deterministic prepared scenes. User-journey tests may start from an empty
  application and create state through the UI.
- Diagnostic access may read internal state, but pass/fail behavior for E2E remains black-box and
  user-observable.

## 5. Repository decision

### 5.1 Same repository

E2E belongs in this repository because the current team benefits from:

- atomic product-and-test changes;
- matching source, build artifact, fixtures, and expected behavior;
- simple local execution;
- no cross-repository version handshake;
- no duplicated release coordination;
- direct review of a behavior change together with its executable specification.

A separate repository is useful when tests have a genuinely independent release cycle, external
black-box deployment, separate ownership, or an access-control boundary. A separate QA team that
must not receive application source can be such a boundary, but it is not an inherent advantage of
E2E and does not apply to Glaze today.

The subsystem can still be extracted later because it is isolated as its own workspace.

### 5.2 Root `/e2e`, not `apps/e2e`

E2E spans `apps/web`, `apps/native`, the backend, and future hosts. It is not a deployable
application, so it belongs at the repository root:

```text
e2e/
  package.json
  tsconfig.json
  config/
  harness/
  tests/
  fixtures/
  baselines/
  artifacts/
```

`pnpm-workspace.yaml` will include the exact `e2e` workspace when implementation starts. E2E owns
its dependencies rather than using the root package as an implicit dependency container.

Existing web E2E experiments are not architectural input and may be removed independently.

## 6. Tool selection

### 6.1 Selected: WebdriverIO + WebDriver/Appium

WebdriverIO provides:

- a TypeScript runner with autocomplete and normal composition;
- the W3C WebDriver action model;
- browser execution;
- Appium integration without changing the test language;
- hooks, reporters, retries, screenshots, and artifacts;
- access to raw driver commands when a platform exposes a unique capability.

Appium drivers are already the platform abstraction. Glaze will add a thin product harness, not a
second complete platform-driver framework.

### 6.2 Why not Playwright as the only runner

Playwright remains excellent for browser-only testing and may be useful for focused product tests,
but it does not provide the permanent native desktop/mobile automation spine required here.
Maintaining an independent Playwright suite and an Appium suite would split the shared scenario
model at the runner boundary.

### 6.3 Why not Maestro

Maestro's concise authoring is a DX reference, especially for mobile flows. Its YAML model and
platform coverage are not sufficient for the typed canvas geometry, renderer-specific assertions,
desktop host, web target, and small inline platform branches required by Glaze.

The Glaze TypeScript API should preserve Maestro-like readability without copying its format.

### 6.4 Why not CodeceptJS

CodeceptJS offers a pleasant actor/helper abstraction, but Glaze would still need custom canvas
accessibility, geometry, targets, native drivers, fixtures, visual baselines, and diagnostics.
Placing another large abstraction above WebdriverIO/Appium would obscure driver behavior without
removing the hard product-specific work.

### 6.5 Why not a custom runner

Glaze needs a domain harness, not a new protocol, runner, session manager, or device driver. Custom
code is limited to product semantics and verified compatibility gaps.

### 6.6 Why no Tauri service

The packaged application is tested as a macOS application through Mac2. Tauri is an implementation
detail rather than an automation boundary. A Tauri-specific WebdriverIO service would add a second
native route without improving the product-level test contract and would not solve the future
native mobile surface.

### 6.7 Why no web-to-native converter or code generator

No researched tool can reliably translate a browser scenario into native desktop/mobile behavior
while preserving canvas geometry, OS surfaces, touch semantics, and meaningful platform branches.
Generated duplication would still require manual maintenance at every divergence.

The shared typed harness is the reuse mechanism: one authored scenario is executed by different
WebDriver/Appium targets. Platform-specific behavior remains explicit rather than hidden in
generated files.

## 7. Cost model

The initial local software stack is open source and has no recurring fee:

- WebdriverIO;
- Appium server and drivers;
- Chromium/WebDriver;
- Xcode tooling already required for macOS/iOS development;
- Android Emulator when Android is added;
- local screenshots and image comparison.

Future costs may include physical devices, Apple distribution capabilities, hosted macOS workers,
device farms, artifact storage, and commercial visual-testing services. None is required for the
first web/macOS proof.

## 8. Target model

A target is configuration for a runnable product environment, not another implementation of test
behavior.

```ts
interface E2ETarget {
  id: string
  host: 'web' | 'native'
  os: 'web' | 'macos' | 'ios' | 'android'
  renderer: 'wasm' | 'metal' | string
  input: 'mouse-keyboard' | 'touch'
  baselineKey: string
}
```

The target is immutable identity metadata. Driver capabilities remain in the corresponding
platform config, which validates the selected target before constructing them; putting capabilities
inside the target would couple the shared runtime contract back to a particular transport.

Initial targets:

```text
web-chromium-wasm
macos-metal
```

`GLAZE_E2E_TARGET` is the single runtime selection. Each platform config resolves it once through
the canonical frozen target registry, validates that it matches the config file being loaded, and
passes that same object to runner, baseline, artifact, service, and later harness construction.
Missing/unknown IDs and a web/macOS config mismatch fail before WDIO creates a session. Helper
paths never re-read the environment, and arbitrary target lookups do not cast strings into the
literal-ID union.

The common WDIO config uses the public `Options.Testrunner` type from a directly and exactly pinned
`@wdio/types` dependency. Complete platform configs use `WebdriverIO.Config`. Mac2-only capability
fields absent from WDIO core are represented by a local exact structural extension checked with
`satisfies`, not by `any`, casts, global augmentation, or a compatibility layer.

The common config installs `@wdio/visual-service` only for web. A Mac2 session contains Appium
only and uses the local W3C element-screenshot/PNG comparator. This is a runtime isolation rule,
not merely an authoring convention: the pinned visual service executes browser JavaScript while
initializing a non-mobile session, before any visual assertion is called.

Each target asserts its renderer identity during startup. `web-chromium-wasm` fails if it is not
actually running WASM, and `macos-metal` fails if it is not actually running Metal. E2E never
silently descends to another renderer, and Pixi never receives a permanent baseline.

For the native target, “running Metal” means that the current live native host has received a
non-negative acknowledgement for at least one real `applyDeltas` call. Merely constructing the
host or attempting synchronous initialization is not readiness. Rejected/negative deltas, a dead
host generation, fallback, and teardown keep or restore the public status to `loading`.

The pinned WDIO static-server service serves the web build on port 4173 and the browser connects to
`http://127.0.0.1:4173`. That service version has no host option and internally binds by port; a
loopback-only listener would require an explicit serving-transport replacement or patch, never an
unsupported configuration property.

Future targets:

```text
ios-simulator
ios-device
android-emulator
android-device
```

Windows remains absent until the Windows product host and current automation ecosystem can be
evaluated. The accessibility contract is compatible with Windows UI Automation, so this deferral
does not require a product redesign.

## 9. E2E workspace boundaries

```text
e2e/
  config/
    targets/
      web.ts
      macos.ts
      ios.ts                 # future
      android.ts             # future

  harness/
    core/
      session.ts
      target.ts
      element.ts
      input.ts
      keyboard.ts
      artifacts.ts

    editor/
      editor.ts
      node.ts
      handles.ts
      gestures.ts
      visual.ts

  tests/
    app/
    editor/

  fixtures/
  baselines/
  artifacts/                 # generated and ignored
```

The first milestone creates only files it actually uses; the tree is a boundary definition, not a
request for empty scaffolding.

Dependency direction is strict:

```text
harness/editor -> harness/core
harness/core   -X-> harness/editor
tests/editor   -> harness/editor + harness/core
tests/app      -> harness/core
```

There is no generic `platforms/` behavior folder. Platform differences live in target/session/input
bindings or in an explicitly platform-specific test. Editor behavior never lives in target config.

## 10. Test authoring contract

The harness exposes a small set of composable primitives rather than one adapter per product
feature.

Core primitives include:

- application launch, close, reload, and deterministic reset;
- role/name lookup for standard UI;
- mouse, touch, keyboard, wheel, and gesture sequences;
- observable waits without fixed sleeps;
- screenshots, logs, and failure artifacts;
- typed target metadata.

`createHarness()` resolves the runtime target once and injects that same canonical frozen object
through app, editor, locator, position, canvas, and visual bindings. Runtime helpers never re-read
the environment. Platform configuration performs its own pre-session consistency check, but a
running harness cannot silently switch selector or renderer transport.

Editor primitives include:

- the canvas root;
- `editor.node(name)` through the canvas accessibility tree;
- physical click, double-click, drag, and relative-point click;
- contextual handles exposed by product accessibility;
- renderer-keyed visual assertions.

Example:

```ts
test('moves a canvas object', async ({ app, editor, target }) => {
  await app.openFixture('single-rectangle')

  const rectangle = editor.node('Movable rectangle')
  await rectangle.click()
  await rectangle.dragBy({ x: 120, y: 80 })

  await expect(rectangle).toBeSelected()
  await expect(editor.canvas).toMatchVisual('rectangle-moved')

  if (target.os === 'macos') {
    await app.keyboard.press('Meta+Z')
  }
})
```

The `if` is allowed for a small local difference. Substantially different behavior uses an
explicit file:

```text
move-object.e2e.ts
window-management.macos.e2e.ts
notifications.ios.e2e.ts
```

Raw WebdriverIO remains available for one-off standard capabilities. It must not become a second
canvas locator API.

## 11. Real-input boundary

E2E must not call product functions such as `moveNode`, `select`, `resizeNode`, or renderer hit-test
helpers to perform the action under test.

Allowed action paths:

```text
test
  -> target-selected WebDriver BiDi or Appium/XCTest input binding
  -> browser or OS automation input source
  -> production event handling
  -> production canvas hit-test
  -> product behavior
```

Disallowed action paths include:

- JavaScript `element.click()` injection;
- manual `dispatchEvent`;
- calling Zustand, SceneGraph, renderer, or editor commands;
- setting selection or object geometry directly;
- invoking accessibility activation as a substitute for pointer behavior in pointer tests.

On web, the binding requires WebDriver BiDi and uses `input.performActions` plus
`input.releaseActions`. Chromium's classic WebDriver endpoint dispatches a duration-bearing move at
its destination and then waits, so it does not satisfy the continuous-motion contract. BiDi input
interpolates the move while still exercising browser hit-testing and the production pointer event
path. It does not necessarily move the host operating-system cursor visibly; the important contract
is the real browser input route, not a JavaScript shortcut.

On macOS, product controls retain their AX element identity and use Mac2's official
`macos: click { elementId }` route to `XCUIElement.click()`. Canvas clicks use Mac2's coordinate
click so the pointer lands through the mirror on the renderer, and canvas drags use one classic W3C
move/down/move/up sequence synthesized by XCTest. Mac2 rejects a zero-duration classic pointer
move, so only the semantic zero-duration move is normalized to the proven 2 ms protocol floor; the
actual drag remains 300 ms. These are OS automation gestures, not accessibility activation, DOM
`click()`, or product commands.

AX bounds may be fractional, but W3C pointer waypoints are normalized to finite, non-negative
integer viewport coordinates exactly once with deterministic rounding. Invalid/empty bounds,
relative points outside `[0, 1]`, and non-finite deltas fail before a pointer source is created.
Action history is outcome-aware: `succeeded` is appended only after `perform()` resolves; rejection
appends `failed` with a copied error summary and rethrows the original error. Entries are deep
immutable snapshots, including points, transitions, and failure metadata.

WDIO elements are converted to bounds through the atomic public W3C
`browser.getElementRect(element.elementId)` command. Nodes retain only their semantic name and
re-query the Canvas root plus node before every bounds/click/drag operation; separate location/size
reads or a cached element would create a stale/non-atomic input seam.

Setup is separate from action. A focused test may load a deterministic fixture before the scenario
begins; every action being tested still travels through UI input.

## 12. Canvas detection decision

### 12.1 One detector only

Canvas detection uses the product accessibility tree. The public query is intentionally small:

```ts
editor.node('Movable rectangle')
```

The query is automatically scoped to the canvas accessibility root. It cannot collide with a
Layers-panel row or another application control carrying the same visible name.

Fixture authors keep canvas names unique. An ambiguous canvas name fails immediately with a useful
error. The harness does not pick the first result.

The product itself continues to allow duplicate layer names. Global uniqueness is not imposed on
real documents merely to simplify automation; uniqueness is a controlled-fixture convention.

There is no public `within`, `accessibleId`, internal `nodeId`, OCR, template, coordinate, or visual
fallback.

The transport is WDIO `aria/<name>` on web and one Mac2 native predicate over `title` on macOS.
Packaged WebKit inspection proved that its spoken HTML accessible names are exposed in Mac2's
`title` while `label` may be empty. WDIO 9.29.1 chainable element arrays are materialized through
their public `getElements()`
method; the internal root seam is structurally compatible with both `Browser` and `Element` and is
not exposed as an author-facing scope API. Mac2 predicate literals escape supported Foundation
characters. A NUL-containing accessible name fails before query because Foundation rejects the apparent
`\\0` escape; the resolver does not normalize the name or fall back to another selector.

Observable waits distinguish a successful value, a deliberately retryable materialization/stale
condition, and a fatal invariant/programming failure. Fatal failures terminate on the first WDIO
callback. Timeouts report the last value and retryable error, while driver/session failures keep a
separate classification and original cause. No path relies on the identity of an error rethrown by
`browser.waitUntil`.

Canvas visual assertions keep one author API but two verified renderer transports. Web uses
visual-service `checkElement`; Mac2 uses Appium Mac2's standard W3C element-screenshot endpoint and
local PNG comparison, with no native visual-service initialization and no browser JavaScript. Both
enforce a `0.5%` mismatch threshold and renderer-keyed baseline folders. Native PNG normalization
supports grayscale, gray-alpha, RGB, RGBA, and indexed palettes (including alpha) through the
pinned decoder's public palette expansion; invalid images, mismatched dimensions, unsafe tags, and
invalid baseline updates fail closed.

### 12.2 Why accessible names, not DOM IDs

`aria-label` and semantic roles are designed to project into platform accessibility APIs. There is
no authoritative cross-platform guarantee that an arbitrary HTML `id` or `data-*` value becomes
the same native automation identifier in WKWebView and Android WebView.

Therefore:

- accessible name is the stable test-facing selector for controlled fixtures;
- the existing `nodeId` may appear as `data-node-id` for synchronization and diagnostics only;
- `nodeId` never appears in test scenarios;
- ambiguous accessible names are an authoring error;
- no opaque UUID is appended to the spoken accessible label.

This also creates a genuine accessibility feature rather than an automation-only side channel.

## 13. Product accessibility architecture

### 13.1 No second source of truth

The existing `SceneGraph` is already the semantic hierarchy. `BaseNode` already owns name, type,
parent, components, appearance, and local transform. `NodeTypeConfig` already owns type behavior.
The canvas state provider already owns viewport, selection, hover, and editing state.

Glaze will not persist a second mutable `AccessibleSceneTree` in Yjs, Zustand, or another store.

Instead:

```text
SceneGraph + NodeTypeConfig + CanvasStateProvider
                       |
                       v
          AccessibilityProjection
                       |
                       v
              SpatialMirrorDOM
                       |
                       v
        browser / operating-system AX tree
```

`AccessibleSceneNode` is a read-only projected value or render fingerprint, never a new source of
truth.

### 13.2 New product semantics are minimal

Only information not already represented in the domain model is added. The likely static type
facet is:

```ts
interface AccessibilityConfig {
  role: AccessibleRole
  exposure: 'always' | 'when-visible' | 'contextual'
}
```

It belongs alongside existing `NodeTypeConfig` behavior and must be exhaustive for `NodeType`.

Everything else is derived through canonical accessors:

```ts
name       = node.name
locked     = node.components.appearance.locked
visible    = node.components.appearance.visible
children   = graph.getChildIds(node.id)
editable   = getEditingConfig(node).textEditable
selected   = state.getSelection().selectedIds.has(node.id)
editing    = state.getEditingState().nodeId === node.id
```

Capabilities are never copied into another persisted property bag.

Spatial projection consumes a readonly canonical affine value from engine geometry. Its local
formula matches render-core's `T(center) · R · F · T(-center)`, and world composition owns a
guarded direct walk over authoritative `parentId` links. It left-multiplies from child to root,
rejects a repeated node ID with a deterministic invariant error, and does not depend on the
order-unstated `SceneGraphLike.getAncestors` result. Renderer parity includes a non-commuting
grandparent/parent/child corpus, not only a single rotated parent.

### 13.3 Product-code placement

The intended ownership is:

```text
packages/engine/src/accessibility/
  types.ts
  describeNode.ts

apps/web/src/features/editor/core/accessibility/
  CanvasAccessibilityController.ts
  SpatialMirrorDom.ts
  attachCanvasAccessibility.ts
```

The engine owns pure semantics. The web/editor surface owns DOM and focus integration. The E2E
workspace only consumes the resulting public accessibility tree.

The controller mounts at the canvas surface independently from the rendering backend, so switching
or replacing a renderer cannot change the accessibility contract.

### 13.4 Exposure rules

The logical product projection covers user-meaningful objects on the active page:

- pages and meaningful containers;
- frames and groups;
- shapes, paths, images, text, lines, arrows, connectors, and slices;
- components and instances through their effective semantics;
- contextual interaction targets that are currently visible to a person.

Raw renderer internals, tessellation, display-list nodes, tiles, GPU resources, and invisible
implementation objects never appear.

State rules:

- invisible objects may remain in the internal projection but are absent from the system AX tree;
- locked objects remain exposed with their state;
- offscreen objects remain part of the logical active-page accessibility model but are not
  physically clickable until a human-like pan/zoom makes the interaction point available;
- clipping affects exposed/hittable spatial bounds;
- resize handles, rotation handles, path vertices, gradient stops, and connector endpoints are
  contextual nodes only while the product visibly presents them.

### 13.5 Minimal spatial DOM

When accessibility is enabled, the mirror uses one simple element per exposed object and no
decorative wrapper per node:

```html
<div data-canvas-accessibility-root role="main" aria-label="Canvas" tabindex="0">
  <div
    role="group"
    aria-label="Movable rectangle"
    data-node-id="diagnostic-only"
    style="position:absolute;opacity:0;pointer-events:none;transform:...;width:...;height:..."
  ></div>
</div>
```

The exact ARIA role pattern and focus strategy are validated with real assistive technology and
browser AX inspection. Runtime states use only attributes valid for the chosen role;
`role="application"` and a selection attribute are not selected speculatively.

DOM constraints:

- no event listener per node;
- no React component per node;
- no duplicated textual subtree;
- no transition or animation;
- no `will-change` per node;
- no `display:none`, `visibility:hidden`, or `aria-hidden` on exposed nodes;
- `pointer-events:none`, so the mirror never intercepts pointer input;
- batched DOM writes;
- keyed incremental reconciliation;
- only the active page is materialized.

The Mirror DOM holds DOM handles only, not descriptors, graph order, hidden hierarchy, or a second
editable scene. The controller reads authoritative sibling order once per affected parent and
performs a right-to-left, handle-only placement pass, making final AX order independent of dirty-ID
delivery order without rewriting node styles.

Dirty reconciliation uses one scheduled-frame record containing a monotonic generation and graph
identity. A callback validates that record before touching bookkeeping or dirty IDs, so a cancelled
old-graph callback remains harmless even if the host invokes it after graph swap or destroy.

### 13.6 Geometry is a shared product invariant

Accessibility must not independently reimplement canvas transform mathematics. Its screen-space
bounds must come from the same canonical transform/projection contract as the renderer and hit-test
system.

This is especially important because the current engine documents a limitation for children of
rotated ancestors in some world-bounds calculations. A naive accessibility implementation could
report a valid-looking rectangle at the wrong screen location.

Before the mirror is trusted:

- establish or extract one canonical world/screen matrix contract;
- make renderer projection and accessibility consume it;
- verify the resulting DOM/AX rectangle against the rendered object;
- cover rotation, nesting, clipping, device-pixel ratio, pan, and zoom.

Viewport pan/zoom should update a common root transform when that remains equivalent to the
canonical renderer projection. Per-node geometry updates occur only for changed nodes and affected
descendants.

### 13.7 Activation and normal-product performance

Accessibility ships as a normal product subsystem. It is not compiled only for E2E.

Like Figma's approach, expensive mirror materialization may be enabled through the product's
screen-reader/accessibility setting and loaded lazily. E2E launch configuration enables the same
product feature; it does not import a test implementation.

When disabled:

- no mirror nodes;
- no accessibility reconciliation loop;
- no per-node accessibility subscriptions;
- effectively zero steady-state canvas cost beyond the small feature gate.

When enabled:

- initial materialization is `O(N)` for exposed nodes on the active page;
- a scene change is `O(changed nodes + geometrically affected descendants)`;
- viewport changes should be `O(1)` when a shared transform is valid;
- structure changes reconcile only affected branches.

The initial implementation does not introduce accessibility virtualization before measurement,
because virtualization can damage real navigation and make offscreen semantics incomplete.

Benchmarks cover 1k, 10k, and 100k-node scenes. If materialization is not viable at large scale,
optimization happens behind the projection/controller boundary without changing the E2E query.

## 14. Figma and Penpot research conclusions

### 14.1 Figma

Figma is the closest product precedent:

- it builds an internal accessibility representation from canvas layers;
- it incrementally updates the representation;
- a recursive Mirror DOM exposes roles, names, hierarchy, state, and spatial information;
- selection/focus and live regions synchronize canvas behavior with accessibility;
- screen-reader support is an explicit product setting.

Direct inspection of Figma with screen-reader adaptation enabled confirmed a hidden `Board` main
region containing nested `Document`, page, frame, group, and object nodes with `role`, `aria-label`,
and internal node IDs.

Direct inspection also found an important limitation: the inspected hidden DOM element's
`getBoundingClientRect()` did not itself prove Figma uses that rectangle as an E2E click target.
Therefore Figma proves the product accessibility architecture, not the correctness of Glaze's
spatial locator. Glaze explicitly guarantees and tests spatial bounds.

Implementation protocol:

1. When behavior is unclear, inspect Figma and its public engineering material.
2. Treat it as a reference, not an authority.
3. Prefer Glaze's own invariant when Figma is ambiguous, unsuitable, or appears incorrect.
4. Verify the chosen behavior in Glaze's browser AX tree and through real input.

### 14.2 Penpot

Penpot's public renderer tests emphasize:

- deterministic documents;
- layer-panel DOM controls;
- fixed-coordinate pointer actions;
- real Playwright mouse input;
- canvas screenshots and renderer-focused fixtures.

No equivalent public spatial semantic mirror was found. Penpot is therefore useful for canonical
renderer scenes and visual-regression strategy, but not selected as the canvas locator model.

## 15. Actions, observations, and oracles

The architecture separates three concerns.

### 15.1 Detection

Detection answers "where is the named product object?" and uses only the accessibility tree.

### 15.2 Action

Canvas action uses AX-provided screen/viewport bounds and physical-style browser/OS input
sequences. Normal application controls preserve element identity so native XCTest can choose the
control's real accessibility hit point; web still clicks the same control through BiDi coordinates.
This distinction is internal to the target binding and never appears as a platform branch in a
scenario.

Default `click()` uses a deterministic point in the reported bounds. Irregular or hollow geometry
may use an explicit relative point chosen by the test author:

```ts
await editor.node('Curved arrow').clickAt({ x: 0.2, y: 0.7 })
```

This remains external pointer input and does not query or call the engine's hit-test function.

### 15.3 Oracle

Pass/fail assertions prefer user-visible outcomes:

- AX state such as selection or availability;
- visible property-panel values;
- canvas selection chrome;
- renderer-specific screenshots;
- exported output;
- persistence after reload/reopen;
- system-visible native behavior.

Visual screenshots are an oracle, not a locator. Web/WASM and macOS/Metal have separate baseline
keys and tolerances. They are not forced into a universal pixel baseline.

Read-only internal data may be attached to diagnostics or used by product-level invariant tests.
It is not the sole E2E pass/fail oracle for user behavior.

## 16. Fixtures and deterministic state

Three categories are allowed:

1. **User journeys** begin from a normal empty or reset application and create state through UI.
2. **Focused behavior tests** open a deterministic prepared scene, then perform the tested actions
   through UI.
3. **Renderer canonical scenes** isolate visual features, backend differences, and regressions.

Fixture setup is permitted because it prepares the precondition rather than performing the action
being tested. A fixture is user-openable product data, not a hidden command that mutates the object
during the scenario.

The E2E-build fixture launcher owns one private module-level coordinator rather than a component
callback or a product-global command bus. Only one replacement may run across mounts. Mounted
controls subscribe to immutable coordinator snapshots and register short-lived owner tokens; an
unmounted/stale owner can neither navigate nor publish UI state. Once replacement has mutated the
fixed workspace, cancellation or failure compensates to the canonical absent state (no index entry
and no fixture database) before releasing the operation lock. A failure before the first mutation
preserves existing user-openable fixture data. IndexedDB `blocked` notifications are progress, not
completion or failure, so the same operation remains single-flight until deletion settles. The UI
exposes disabled/progress/error state and permits a clean retry after a terminal failure.

The launcher is admitted only by a direct `import.meta.env.VITE_E2E === '1'` branch around its lazy
import. The validated runtime env object may still expose the flag to E2E-only code, but it is not
the tree-shaking boundary: a normal build must contain neither the launcher module nor its strings.

Deterministic profiles will eventually control locale, window size, DPR, fonts, animation, time,
network data, project state, viewport, and backend identity as required by each suite. The first
proof controls only the dimensions necessary for its single scene.

## 17. First vertical milestone

### 17.1 Scope

Build only enough infrastructure to prove the permanent path:

- root `e2e` workspace;
- WebdriverIO runner;
- web/WASM target;
- packaged macOS/Metal target through Appium Mac2;
- core session and input primitives used by the proof;
- editor accessibility locator and bounds;
- minimal failure artifacts;
- product accessibility projection/mirror necessary for a named rectangle;
- one shared spec.

The accessibility implementation must be generic in architecture and exhaustive where the type
system requires it. The E2E behavioral coverage remains one scenario.

### 17.2 Proof test

```ts
test('selects and moves a canvas object', async ({ app, editor }) => {
  await app.openFixture('single-rectangle')

  const rectangle = editor.node('Movable rectangle')

  await rectangle.click()
  await expect(rectangle).toBeSelected()

  await rectangle.dragBy({ x: 120, y: 80 })

  await expect(rectangle).toHavePosition({ x: 320, y: 280 })
  await expect(editor.canvas).toMatchVisual('rectangle-moved')
})
```

The exact position assertion may read a visible transform/property control rather than internal
scene state. The screenshot confirms the canvas result and uses a baseline keyed by target.

### 17.3 Acceptance criteria

The proof is successful only when:

1. The same spec runs against web/WASM and packaged macOS/Metal.
2. The rectangle is found by its accessible name in the real browser/OS AX tree.
3. Reported bounds correspond to the rendered rectangle.
4. Click uses the selected browser/OS input binding and production hit-testing; canvas input never
   activates the pointer-transparent mirror element.
5. Drag uses a complete move/down/move/up sequence.
6. Selection and final visible position are correct.
7. A deliberate failure produces a screenshot, AX dump, mirror DOM excerpt, pointer coordinates,
   viewport, target identity, renderer identity, and relevant driver logs.
8. Repeating the scenario produces the same result from both disabled and persisted-enabled
   accessibility preference states.
9. Accessibility-disabled normal product performance does not regress measurably in the benchmark.
10. The authoring API remains small enough that the proof test contains no raw platform setup.

No large public harness API is frozen until these criteria pass.

## 18. Testing the accessibility subsystem

Accessibility is tested more deeply than a normal E2E helper.

### 18.1 Pure projection tests

- every `NodeType` has explicit semantics;
- roles and names derive correctly;
- visible, locked, selected, editing, and capability state derive from canonical owners;
- new node types cannot silently omit accessibility behavior;
- no accessibility value is persisted as a duplicate source of truth.

### 18.2 Browser DOM/AX contract tests

Tests inspect the browser's actual accessibility tree, not only HTML attributes. They verify:

- name and role;
- selection and locked state;
- hidden-node exclusion;
- screen bounds;
- updates after rename, move, resize, rotation, reparent, clip, pan, and zoom.

### 18.3 Geometry invariant tests

Product-level integration tests may compare canonical renderer projection to mirror/AX bounds with
approximately one physical-pixel tolerance. These tests may use internal diagnostic data because
they verify the product bridge rather than claiming black-box E2E behavior.

### 18.4 Cross-backend black-box proof

The shared E2E finds by AX, acts through W3C input, and checks visible output on both initial
renderers.

### 18.5 Required canonical cases as the subsystem grows

- nested and rotated objects;
- frames, groups, components, and instances;
- clipping and partial visibility;
- overlapping objects;
- lines, arrows, zero-area axes, and irregular paths;
- hidden and locked objects;
- offscreen objects;
- zoom and DPR changes;
- text editing;
- resize, rotate, path, gradient, and connector handles;
- large 1k/10k/100k documents.

## 19. TDD and implementation workflow

Production work follows outside-in red-green-refactor:

1. State one observable product behavior without depending on implementation.
2. Write the smallest test demonstrating the wished-for contract.
3. Run it and confirm it fails for the expected missing behavior, not a typo or setup error.
4. Add the minimum production code that makes it pass.
5. Run focused and related tests.
6. Refactor only while green.
7. Inspect the running application manually in the Codex in-app browser.

Good behavior tests:

```ts
test('renaming a canvas object changes its accessible name')
test('a hidden object is absent from the accessibility tree')
test('clicking the coordinates reported by AX selects the object')
test('bounds stay aligned after zoom and rotation')
```

Rejected implementation-coupled tests:

```ts
expect(reconciler.internalMap.size).toBe(3)
expect(describeNode).toHaveBeenCalledWith(...)
```

Manual browser verification for every vertical slice includes:

- live DOM inspection;
- actual browser AX inspection;
- accessible role/name/state;
- `getBoundingClientRect()` and screen coordinates;
- pan, zoom, rotation, clipping, and selection as relevant;
- real automated cursor movement, click, and drag;
- visible canvas result.

TDD does not replace this inspection; it prevents the implementation from defining the tests after
the fact.

## 20. Failure artifacts

The proof collects on failure:

- full-window screenshot;
- canvas crop;
- AX tree or relevant subtree;
- minimal mirror DOM excerpt;
- resolved element name, role, state, and bounds;
- every pointer waypoint and button transition;
- viewport, DPR, window size, and target profile;
- renderer/backend identity;
- WebDriver/Appium logs relevant to the failed action;
- visual diff when an image assertion fails.

Artifacts are diagnostics. They do not create a second pass/fail path.
The per-test trace is cleared before each scenario and serialized from its immutable snapshot, so
actions from a previous test cannot leak into a later failure bundle.

One core owner also clears and snapshots attempt-scoped artifact-write errors. The normal bundle
contains exactly `window.png`, full AX/page source, a 12,000-character semantic Canvas excerpt,
pointer actions, redacted environment metadata, and the useful per-spec worker WebDriver log.
Mac2 visual actual/expected/diff write errors join that same registry without replacing the visual
assertion.

Attempt identity comes from the live Mocha context's complete prototype `fullTitle()` plus the spec
path relative to `e2e/`. Its filesystem component is a bounded readable slug plus a deterministic
digest over the complete identity, so nesting, punctuation, Unicode, truncation, and separate specs
cannot overwrite one another. Retry directories remain one-based `attempt-N` children.

The pinned local runner sets a per-spec/CID worker-log path before WDIO replaces the environment
variable with a launcher-oriented `wdio.log`. The config snapshots and injects the original path;
the collector canonicalizes both root and candidate and rejects symlink escapes. Capability
redaction recursively covers common cloud credential keys and credential-bearing URLs while
retaining non-secret diagnostic fields.

The bounded excerpt anchors to the target-shaped semantic Canvas root, then the exact renderer
status when the mirror is not yet mounted, then a deterministic prefix. It never treats asset names
such as `CanvasPool` as the mirror.

## 21. Risks requiring proof rather than assumption

1. **macOS WebView AX projection:** Mac2 must expose the mirror's semantic labels and useful bounds
   from the packaged application.
2. **Driver query mapping:** packaged WebKit exposes spoken HTML accessible names through Mac2's
   `title`, not its identifier and not reliably its `label`. The harness hides the exact `title`
   predicate while retaining one AX detector and no fallback.
3. **Invisible spatial DOM:** the chosen hidden styling must remain in AX, preserve correct bounds,
   avoid layout influence, and never intercept input.
4. **Canonical transforms:** nested rotation and clipping must match the renderer exactly.
5. **Large trees:** simple DOM still has memory and AX snapshot cost at 10k-100k elements.
6. **Native tree depth:** future XCUITest snapshots have depth limits; the mobile proof must measure
   real documents before committing to a deep mirror shape.
7. **Visual stability:** Metal and WASM require separate calibrated baselines and tolerances.
8. **Automation input semantics:** the proof must demonstrate that generated events follow the same
   production path as manual input.

Failure of a proof may change a transport binding or mirror implementation. It must not introduce
locator fallbacks or product-action backdoors.

## 22. Deferred decisions

The following are intentionally decided when their product target exists:

- Windows driver choice;
- canonical iOS simulator/device profiles;
- canonical Android emulator/device profiles;
- notification and permission scenarios;
- cloud provider and device-farm configuration;
- hosted CI cadence;
- baseline storage outside Git if repository size demands it;
- stylus, pressure, trackpad, and multi-touch coverage beyond the first needed feature;
- large-suite taxonomy and intentionally-red test selection.

These do not block the web/macOS vertical proof.

## 23. Permanent invariants

The following decisions are intended to survive implementation details:

1. E2E stays in the application repository unless organization/security boundaries materially
   change.
2. General E2E and editor/canvas E2E remain separate layers.
3. Tests act through external UI input.
4. Canvas detection uses one product accessibility tree.
5. Accessibility is a real product feature, not E2E code.
6. SceneGraph remains the source of truth; accessibility is a projection.
7. Renderer and accessibility share canonical geometry.
8. Visual output is asserted per renderer target.
9. Small platform differences may use typed branches; large differences use separate specs.
10. Local execution is sufficient until paid infrastructure provides real value.
11. Tests specify desired behavior before production implementation.
12. Every implemented vertical slice is inspected in the real browser/AX environment.

## 24. Primary research references

- [Figma: Building accessibility into a canvas-based product](https://www.figma.com/blog/building-accessibility-into-a-canvas-based-product/)
- [Figma accessibility settings](https://help.figma.com/hc/en-us/articles/35063862380311-Accessibility-at-Figma)
- [Figma: Use FigJam with a screen reader](https://help.figma.com/hc/en-us/articles/14477051168791-Use-FigJam-with-a-screen-reader)
- [Appium Mac2 driver](https://github.com/appium/appium-mac2-driver)
- [Appium XCUITest: element lookup and WKWebView accessibility](https://appium.github.io/appium-xcuitest-driver/latest/troubleshooting/element-lookup/)
- [Appium XCUITest: hybrid applications](https://appium.github.io/appium-xcuitest-driver/9.10/guides/hybrid/)
- [Appium UiAutomator2 driver](https://github.com/appium/appium-uiautomator2-driver)
- [Chromium accessibility on Android](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/accessibility/browser/android.md)
- [WAI-ARIA accessible names and descriptions](https://www.w3.org/WAI/ARIA/apg/practices/names-and-descriptions/)
- [Penpot repository](https://github.com/penpot/penpot)
