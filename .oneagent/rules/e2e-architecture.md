---
name: "e2e architecture"
description: "Architecture and API docs for e2e"
globs: "e2e/**"
applyTo: "e2e/**"
---

# Glaze E2E

Status: the permanent E2E foundation is implemented for local web/Chromium/WASM and
macOS/Metal execution. iOS, Android, Windows, and remote-provider support are typed extension
points only; they are not runnable product targets yet.

This document records the permanent architecture, authoring constraints, rejected alternatives,
current support boundary, and the remaining work needed to grow the suite.

## Current implementation

The root `e2e` workspace currently contains:

- WebdriverIO configurations for the supported `web-chromium-wasm` and `macos-metal` targets;
- a capability registry that is the source of truth for target selection and feature support;
- execution profiles that separate logical target identity from local/remote run placement;
- composable platform adapters for app lifecycle, input, accessibility, files, and artifacts;
- a target-neutral core harness and a separate editor/canvas domain harness;
- shared, platform-specific, visual, performance, and future-behavior product specs;
- internal framework tests colocated under a source-mirroring `__tests__` tree;
- a shared vertical editor flow exercised through real WebDriver/Appium input on web and macOS;
- target-keyed artifacts and renderer-specific visual profiles.

Only web and macOS are runnable today. Future target definitions exist to prove compile-time
extension boundaries and prevent the current design from hard-coding desktop assumptions. They do
not imply supported build commands, installed Appium drivers, application bundles, or completed
native verification.

## Goal

Build one long-lived E2E system for the whole Glaze product that:

- runs locally for free today;
- can later run against local devices and paid device farms without rewriting tests;
- exercises the application through visible UI input rather than calling product commands that
  perform the tested action;
- shares scenarios between web and native targets;
- allows small inline platform differences without duplicating an entire test;
- allows completely platform-specific test files where the product behavior is genuinely
  different;
- tests the editor canvas and renderer-specific output as a first-class concern;
- remains usable for future macOS, Windows, iOS, and Android applications;
- keeps general product E2E infrastructure independent from editor-only canvas support.

The suite is allowed to contain tests for intended future behavior that currently fail. This is a
small internal project with close communication, so the usual rule that the default suite must
always be green is not a product constraint.

## Current product assumptions

- The application is expected to evolve toward `host`, `web`, and `native` boundaries.
- macOS production rendering uses Metal.
- web production rendering uses the WASM renderer.
- PixiJS has been removed; the E2E architecture must not reintroduce it or any
  fallback-renderer assumptions.
- Windows, iOS, and Android support is expected later.
- Native-only product functionality may include notifications, permissions, system dialogs,
  filesystem access, menus, multiple windows, deep links, and other OS integrations.
- Expensive suites should initially be invoked locally and intentionally, not every few minutes.
- Paid device farms and hosted native runners are deferred until the product earns enough to
  justify them.

## Decisions already made

### Location

The E2E system will live in the root-level `/e2e` directory in the application repository.

It will be a private pnpm workspace with its own `package.json`, dependencies, TypeScript config,
runner config, scripts, tests, fixtures, baselines, and generated artifacts.

It must not use the root package as an implicit dependency container. When implemented,
`pnpm-workspace.yaml` should include the exact `e2e` directory.

Reasons:

- the suite exercises the shared product in `packages/client/product` through independent web and
  native composition roots, and may also cover `apps/server` — which lives in the private
  `glaze-server` submodule, with `apps/server` a symlink into `.private/glaze-server`, so
  server-backed scenarios require access to that repository — rather than belonging to one app;
- it is a test subsystem, not a deployable product application;
- Appium, WebdriverIO, computer-vision, and artifact dependencies stay isolated;
- pnpm and Turborepo can treat it as a real workspace and task-graph node;
- the whole subsystem can be extracted later if a separate repository ever becomes useful.

Product accessibility and deterministic E2E fixtures live with the shared product in
`packages/client/product`. Only platform startup, renderer selection, and host integration belong in
`apps/web` or `apps/native`; the root `/e2e` workspace consumes both hosts through one target-neutral
harness. This ownership is intentional: accessibility is a product capability, fixtures are
test-build product setup, and neither is a web-host implementation detail.

### Repository strategy

Keep E2E in the application repository.

The advantages relevant to this team are atomic application-and-test changes, simpler local
execution, access to matching build artifacts and fixtures, and no cross-repository version
coordination. A separate repository currently adds coordination without providing a compensating
security or team-ownership benefit.

### Primary automation direction

The selected direction, pending a vertical proof-of-concept, is:

- WebdriverIO as the TypeScript runner and common client API;
- browser WebDriver sessions for web targets;
- WebdriverIO plus Appium for native targets;
- Appium Mac2 for macOS;
- Appium XCUITest for iOS;
- Appium UiAutomator2 for Android;
- a Windows automation backend to be selected when the Windows host architecture is known.

Appium drivers already provide the primary platform abstraction. Glaze must not build a second
complete driver framework on top of them.

### No Tauri-specific core dependency

`@wdio/tauri-service` is not part of the selected native path.

The macOS suite should test the packaged desktop application through Appium Mac2. Tauri is an
implementation detail and must not define the test architecture. A fast browser target already
covers the web-only execution mode.

### Real UI interaction boundary

Tests must not move, create, rotate, or otherwise mutate editor objects by calling internal Glaze
functions that implement the action being tested.

Actions must travel through the automation input stack:

- W3C pointer, keyboard, and wheel actions where supported;
- Appium/native gestures where a driver requires them;
- mouse-like input on desktop targets;
- touch and multi-touch input on mobile targets.

Using test-only observability is a separate decision from using test-only control. Read-only
diagnostics may eventually be acceptable, but an internal command that performs the tested action
is not.

### Platform differences in tests

Three mechanisms will be supported:

1. A shared test with no platform branch.
2. A small, typed runtime branch for a local difference.
3. A platform-specific spec file for a substantially different or exclusive feature.

Illustrative runtime branch:

```ts
if (platform.isMobile) {
  await input.pointer.longPress(point);
} else {
  await input.pointer.rightClick(point);
}
```

Illustrative filenames:

```text
export.common.e2e.ts
notifications.ios.e2e.ts
notifications.android.e2e.ts
window-management.macos.e2e.ts
window-management.windows.e2e.ts
```

Repeated platform differences should be hidden behind a shared semantic operation. One-off
differences may remain as explicit `if` statements in the test.

### Cost

The required local stack is open source and has no recurring fee.

Potential future costs are physical hardware, hosted macOS runners, device farms, advanced Apple
Developer Program capabilities, distribution/notarization, and external visual-testing services.
None is required for the initial local web, macOS, Android Emulator, or iOS Simulator workflow.

## Implemented architecture

```text
e2e/
├── package.json
├── tsconfig.json
├── config/
│   ├── createWdioConfig.ts
│   ├── executionProfile.ts
│   ├── remoteProvider.ts
│   ├── suites.ts
│   ├── visualBaseline.ts
│   └── targets/
│       ├── web.ts
│       ├── macos.ts
│       ├── ios.ts
│       └── android.ts
├── harness/
│   ├── core/
│   │   ├── accessibility/     # target-neutral element access
│   │   ├── input/             # input composition and driver transports
│   │   ├── lifecycle/         # app, session, and fixture lifecycle
│   │   └── runtime/           # targets, execution context, and adapters
│   ├── editor/
│   │   └── visual/            # editor visuals and renderer-keyed comparison
│   ├── native/                # native-only capabilities used by eligible specs
│   ├── performance/           # reusable performance measurements
│   ├── index.ts               # public authoring surface
│   └── README.md              # public harness contracts
├── reporting/
│   └── failureArtifacts/      # collection, identity, redaction, logs, and manifests
├── specs/
│   ├── app/
│   ├── editor/
│   ├── future/
│   ├── native/
│   ├── performance/
│   ├── renderer/
│   └── <spec>.e2e.snapshots/  # reviewed baselines owned by that spec and profile
├── __tests__/                 # internal tests mirroring config/harness/reporting
└── artifacts/                 # generated and gitignored
```

`specs` is exclusively the product E2E authoring surface. `__tests__` validates the framework
itself and mirrors the source tree so framework internals never mix with product scenarios.
Visual baselines live beside their owning spec under
`<spec>.e2e.snapshots/<visualBaselineKey>/<tag>.png`; there is no shared baseline bucket.

Future platform support extends the registries and adapters in these existing boundaries. It must
not introduce parallel platform implementations of the whole harness.

### Targets, not platform implementations

A target describes a runnable environment. It is not a second implementation of WebDriver.

Examples:

```text
web-chromium-wasm
macos-metal
ios-simulator-local
ios-device-local
ios-device-cloud
android-emulator-local
```

A target owns configuration such as:

- WebDriver/Appium capabilities;
- browser, application path, bundle ID, or package ID;
- device and OS selection;
- renderer and visual-baseline identity;
- local or cloud connection details;
- maximum parallelism;
- included common and platform-specific specs.

It must not contain editor behavior such as `rotateObject` or `selectLayer`.

### Core harness

The core harness is available to every product E2E test. It should contain a deliberately small
set of reusable primitives:

- application launch, close, reset, and reload;
- element lookup and interaction outside the canvas;
- pointer, touch, wheel, and keyboard input;
- waits based on observable state rather than fixed sleeps;
- generic screenshots and visual regions;
- runtime target/platform metadata;
- failure artifacts, logs, and diagnostics.

Raw WebdriverIO remains available as an escape hatch. A test must not require a custom Glaze
wrapper for every WebdriverIO command.

### Compatibility shims

The first implementation should use common WebdriverIO/W3C commands directly. Small compatibility
fallbacks should be added only when an actual driver does not support an operation or gives it
different semantics.

Potential shape:

```text
harness/core/input/
├── pointer.ts
├── keyboard.ts
├── wheel.ts
├── gestures.ts
└── compat/
    ├── macos.ts
    └── mobile-native.ts
```

There should not be five complete copies of the input API prepared speculatively.

### Editor harness

The editor harness depends on core, never the reverse.

```text
harness/editor -> harness/core
harness/core   -X-> harness/editor
```

The boundary should be enforced with TypeScript aliases and lint rules:

- general app tests cannot import the editor harness;
- core cannot import editor modules;
- editor tests may import both core and editor APIs.

Editor-only responsibilities include:

- locating and bounding the canvas;
- screen, canvas, viewport, and world coordinate conversion;
- visual target discovery;
- canvas-specific gestures;
- renderer/platform visual profiles;
- editor fixtures and editor-specific assertions.

## Test API philosophy

The API has three levels.

### Direct WebdriverIO

Use for standard operations and one-off driver capabilities:

```ts
await driver.$('[data-testid="save"]').click();
await driver.keys(["Meta", "s"]);
```

### Cross-target primitives

Use for stable user-input semantics shared by the suite:

```ts
await input.pointer.drag({ from, to });
await input.keyboard.shortcut("save");
await app.launch();
```

### Domain operations

Use for readable editor scenarios. These compose lower-level input and observation; they must not
invoke product commands that implement the tested behavior.

```ts
const object = await editor.canvas.findVisual("blue-object");
await editor.canvas.drag({ from: object.center, to: destination });
```

## Canvas testing direction

Canvas testing requires both action and oracle design.

### Action

The harness should interact at screen coordinates through mouse/touch automation. It must handle:

- window-to-canvas coordinate conversion;
- viewport offsets and zoom;
- device-pixel ratio and Retina scaling;
- pointer versus touch semantics;
- multi-touch gestures where relevant;
- system UI occlusion and safe interaction regions.

### Observation

The initial direction is external observation through combinations of:

- screenshots and cropped regions;
- image-template or feature matching;
- OCR where text is part of the visible result;
- platform-specific visual baselines;
- visible UI state outside the canvas;
- persistence checks after reload or reopening a project;
- exported-file verification where that is the user-visible result.

Different renderers should not be forced to match one universal pixel baseline. At minimum,
web/WASM and macOS/Metal need separate baselines and calibrated tolerances.

The exact computer-vision stack and the acceptable use of read-only test observability remain open
decisions.

## Explicitly not selected

### Maestro as the primary framework

Maestro has attractive authoring ergonomics, particularly for React Native, but it does not cover
the full web, desktop, canvas, and future multi-platform requirement as one permanent foundation.
Its YAML model would also limit typed composition and custom visual tooling.

Its concise authoring style remains a useful DX reference.

### CodeceptJS as the primary abstraction

CodeceptJS provides a pleasant actor/helper model but would not remove the need for Glaze-specific
canvas coordinates, vision, renderer baselines, target profiles, and native compatibility work.
Adding another abstraction layer above WebdriverIO/Appium does not currently provide enough value.

### A fully custom runner or driver

Glaze should build a domain harness, not replace WebdriverIO, the W3C protocol, or Appium drivers.

### A complete set of speculative platform adapters

Common protocol operations should be used first. Only verified incompatibilities receive a small
compatibility shim.

### Separate E2E repository

There is currently no separate QA organization, access-control boundary, independent release
cycle, or external black-box deployment that outweighs atomic changes and simple local execution.

## Provisional implementation size

These are planning ranges, not estimates for a committed milestone:

- initial general runner/configuration/core harness: roughly 800-1,500 lines;
- useful first editor/canvas harness: roughly 800-2,000 additional lines;
- mature diagnostics, computer vision, and all future targets: likely several thousand lines;
- required production application changes: potentially zero, realistically a small amount for
  deterministic launch configuration, stable non-canvas identifiers, and test environment setup.

The architecture must prefer product accessibility and deterministic environment configuration
over test-only commands that perform user actions.

## Historical research checklist

The following questions drove the initial design and remain useful when extending the suite. The
implemented contracts in `harness/README.md` and code take precedence over speculative wording in
this checklist.

### 1. Independence and observability boundary

- Is a read-only application debug surface allowed if actions still use real UI input?
- May tests read document state to diagnose a failure, or only to assert it?
- Is reading the active renderer/build metadata acceptable?
- Must every assertion be visible to a human, or may persistence/export state be inspected?
- Does “real mouse” require the operating-system cursor to visibly move on web, or are trusted
  WebDriver pointer actions sufficient?

### 2. Canvas oracle

- Which outcomes require exact or tolerant image comparison?
- Which outcomes are better asserted through visible panels, properties, or persistence?
- How should a test locate an object: known fixture position, template matching, feature matching,
  OCR, segmentation, or a combination?
- How do we distinguish “the drag landed on the correct object” from “the final screenshot looks
  approximately right”?
- What visual difference thresholds are meaningful for WASM, Metal, and future renderers?
- Which antialiasing, font, color-profile, and GPU differences must be normalized versus preserved
  as real regressions?

### 3. Deterministic editor state

- How are projects and documents created before a test?
- Are committed fixture files acceptable as user-openable input?
- Do tests create state exclusively through UI, or may setup use a public/server API before the
  scenario begins?
- How are camera position, zoom, selection, fonts, images, locale, time, and animation stabilized?
- What is the reset boundary between tests?

### 4. First target matrix

- Which web browsers are required initially: Chromium only, or Chromium plus Safari/Firefox?
- Which macOS version, resolution, scale factor, and window size define the first baseline?
- Which iOS simulator and Android emulator profiles should become canonical?
- Which renderer will Windows, iOS, and Android use?
- Which targets are release gates, scheduled suites, or manual local suites?

### 5. Input semantics

- Which editor gestures must be identical across mouse and touch?
- Which gestures are intentionally different and need explicit branches?
- Are pressure, stylus, hover, trackpad, pinch, and multi-touch in scope?
- How do we represent keyboard layouts and platform shortcut differences?
- How do we prove that generated input follows the same event path as user input?

### 6. Native-only surfaces

- Which cases are required for notifications, permissions, file dialogs, clipboard, drag-and-drop,
  deep links, menus, multiple windows, and app lifecycle?
- Must remote push notifications be tested, or only local notification presentation and handling?
- Which system surfaces can Appium drivers automate reliably on each OS?
- Where do native-only tests live and how are their fixtures reset?

### 7. Suite taxonomy and local DX

- What are the named suites: smoke, app, editor, canvas, visual, native, full?
- What is the fastest useful developer loop?
- Should one command build/start dependencies, or should build and run remain separate?
- Which failures may retry, and which must fail immediately?
- How are intentionally failing future tests selected or excluded for a particular run?

### 8. Failure artifacts

- Which artifacts are always collected versus only on failure?
- Do we need screenshots before/after every action, video, pointer trails, Appium logs, browser logs,
  accessibility trees, and diff heatmaps?
- What single failure bundle gives enough information to debug a local or cloud run?
- How long are artifacts retained locally and later in CI?

### 9. Visual baseline storage

- Are baselines committed directly to Git or stored with Git LFS/external object storage?
- How are baseline changes reviewed and intentionally accepted?
- Which dimensions form a baseline key: target, renderer, OS, scale, GPU, browser, color profile?
- How do we prevent baseline count from multiplying uncontrollably?

### 10. Test data and backend

- Does local E2E use the real local server, an isolated test server, or both?
- How are users, authentication, collaboration, uploads, and network failures prepared?
- Which setup shortcuts are legitimate environment preparation rather than bypassing tested UI?
- How are secrets kept out of fixtures and failure artifacts?

### 11. Framework details

- Mocha-style specs, Cucumber, or another WDIO-supported test interface?
- Exact naming convention for shared and platform-specific specs?
- Should runtime platform branching use plain typed `if` statements only, or also a small helper?
- Which visual/CV libraries should power canvas location and comparison?
- Which Appium and driver versions are pinned, and how is the local environment bootstrapped and
  validated?

### 12. Proof-of-concept acceptance criteria

The completed vertical spike proved the same meaningful editor flow on web/WASM and packaged
macOS/Metal. Keep the criteria below as regression requirements whenever the runner or input stack
changes materially.

The spike should demonstrate:

- launching both targets from one E2E workspace;
- running one shared spec;
- locating the canvas without invoking an action-producing product API;
- clicking, dragging, keyboard input, and zoom/pan through UI input;
- one small inline platform difference;
- one platform-specific spec;
- visual evidence with separate renderer baselines;
- deterministic reset and rerun;
- useful diagnostics for an intentionally introduced failure;
- acceptable authoring ergonomics and runtime cost.

The public harness is now the permanent authoring boundary. Extend it through capabilities and
small adapters only when a real target or scenario demonstrates the need.

## Research order for future expansion

When adding a new platform or a new class of native/canvas behavior, revisit the relevant questions
in four focused rounds:

1. Define the independence boundary and what counts as a valid assertion.
2. Design the canvas oracle, deterministic fixtures, and visual-baseline model.
3. Select the initial target matrix and native-only scope.
4. Finalize authoring DX, suite commands, artifacts, and spike acceptance criteria.

The first round constrains every later technical choice.
