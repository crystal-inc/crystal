# E2E Platform Extensibility Design

## Goal

Make adding iOS, Android, Windows, additional devices, and remote execution an additive operation while preserving one semantic test API and explicit platform-specific scenarios.

## Target model

Targets are canonical literal definitions, and the public `E2ETarget` union is derived from that registry. This makes contradictory combinations of `id`, `platform`, `host`, renderer, and input impossible to construct through the normal API.

Each target declares semantic harness capabilities in `supports`. These are not Appium/WebDriver session capabilities. They describe what a scenario may rely on, such as `keyboard`, `scrollWheel`, `multiTouch`, `fileImport`, `visualComparison`, `webPageExecution`, or `macosShell`.

Capabilities have two explicit categories. Adapter-backed capabilities name a semantic operation and map to one required adapter slot (`input`, `accessibility`, `file`, `visual`, `session`, or `evidence`). Eligibility-only capabilities describe an environment property used solely for spec selection, such as `webPageExecution`. A total capability definition registry records the category and adapter slot, so the contract test can prove that every adapter-backed capability declared by a target has an implementation.

Input modes are independent capabilities rather than one exclusive `input` value. This permits future hybrid targets such as an iPad with touch and keyboard or Windows with mouse, touch, and stylus.

## Platform adapters

The harness continues to expose one semantic API. Transport differences live in focused registries:

- accessibility location and selection observation;
- input binding;
- file import;
- visual comparison;
- session lifecycle;
- failure evidence.

The existing total locator registry is the model. A capability must have an adapter for every target that declares it. The current Mac2 shell is explicitly named macOS rather than generic native code.

All six adapter boundaries are registered and covered: accessibility (including selection), input, file import, visual comparison, session lifecycle, and failure evidence. The registries may reuse one implementation across several targets, but there is no implicit web or macOS fallback.

## Suite eligibility

`nativeOnly` is removed. Primary suites and exceptional specs use structured metadata:

- `platforms` for behavior inherently owned by an OS;
- `requires` for semantic capabilities.

Eligibility is resolved before WDIO receives spec globs. Shared scenarios remain shared. A small platform difference may still use a typed `if`; a substantially different feature remains a platform-suffixed spec.

Capabilities are assigned at the narrowest useful level. For example, web performance requires `webPageExecution`, renderer specs require `visualComparison`, and the viewport pan spec requires `canvasPan`. This prevents an entire broad suite from being excluded because one spec has a narrower requirement.

## Execution profiles

A logical target is separate from a concrete execution profile. The profile records device, OS version, viewport, DPR, locale, theme, and local versus remote execution.

Visual baseline keys derive from the deterministic visual profile. Artifact paths additionally include an execution profile key and run identity so different devices and parallel farm runs cannot overwrite one another.

The run identity is explicit configuration (`GLAZE_E2E_RUN_ID` in automated/parallel execution) with a collision-resistant generated local default. Tests cover both different profiles and two concurrent identities using the same profile.

## Remote sessions

Remote provider mapping is composed by every target WDIO config through one session resolver. A server-visible application reference replaces a local packaged path and bypasses the local artifact existence check. For iOS/Android this may be an uploaded artifact URL or provider id; Mac2 requires a path visible on the remote Appium host. Local execution remains the default and requires no credentials or paid service; contract tests exercise that default for every target config.

## Contract tests

Tests prove:

1. canonical target definitions are internally consistent;
2. every enabled spec's requirements are a subset of the target's capabilities;
3. every declared capability has its required adapter;
4. mobile targets do not receive web-only, wheel-only, Mac2-only, or unsupported visual specs;
5. accessibility selection uses the correct platform strategy;
6. execution profile keys prevent baseline and artifact collisions;
7. remote configuration is actually composed and does not require a local app.
8. two executions of the same profile use distinct artifact roots;
9. shared semantic specs remain single-source files rather than generated or platform-copied variants.

All implementation follows red-green-refactor. No migration or compatibility layer is introduced.
