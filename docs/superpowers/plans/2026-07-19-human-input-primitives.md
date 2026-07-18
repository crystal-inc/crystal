# Human Input Primitives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build one human-like pointer/keyboard/wheel API whose synchronized gestures run through WebDriver BiDi on web and Appium Mac2 W3C Actions on macOS.

**Architecture:** Physical gestures compile into one immutable tick-aligned input sequence. A capability-checked facade selects one sequence transport for the complete chord; only the final BiDi versus Mac2 transmission differs. Editor nodes, handles, and canvas surfaces delegate to the shared physical API, while the existing Appium touch/pinch binding remains unchanged and outside this phase.

**Tech Stack:** TypeScript, Node test runner, WebdriverIO 9, WebDriver BiDi, W3C Actions, Appium Mac2, Mocha, pnpm.

---

## Execution rules

- Follow red-green-refactor for every behavior change. Do not write production code before the focused test has failed for the intended reason.
- Complete all tasks. Tasks 1–4 establish the engine but are not a stopping-point MVP.
- Do not edit `e2e/harness/core/touch.ts` and do not add iOS-specific functions, configuration, specs, or tests.
- Do not add deprecated names, compatibility aliases, platform fallbacks, fixed sleeps, editor command calls, store mutation, or JavaScript-dispatched synthetic pointer events.
- Keep platform decisions in adapter/transport composition only. Gesture construction and editor objects must contain no `target.id`, `target.os`, `isBidi`, or Appium branches.
- After every task, inspect the complete touched boundary and ask: “Would this look as if it had been planned on day zero?” Remove transitional duplication and misleading names before committing.
- After every task, append a dated entry to `.superpowers/sdd/progress.md` with: completed task, commit, tests run and exact results, discoveries, remaining task, and any live/manual proof still required.
- Preserve unrelated user changes. Before every commit run `git diff --check` and inspect `git status --short`.

## Final file structure

```text
e2e/harness/core/
├── inputBinding.ts           # unchanged single-source touch/multi-touch contract
├── pointerGeometry.ts        # Point/Rect/relative bounds conversion + BoundsTarget
├── inputSequence.ts          # immutable ticks, compiler, validation, protocol sources
├── inputComposer.ts          # uncommon physical sequence builder + generic BoundsTarget
├── motionProfile.ts          # one central human-visible timing profile
├── gesture.ts                # named physical gestures compiled through inputSequence
├── inputTransport.ts         # InputSequenceTransport, resolver, execution/cleanup facade
├── webInputTransport.ts      # BiDi last-mile sender
├── macosInputTransport.ts    # Appium Mac2 classic W3C last-mile sender
├── controlActivation.ts      # native-control activation, separate from canvas gestures
├── input.ts                  # public Input/PointerInput surface and composition root
├── keyboard.ts               # keyboard convenience over the shared sequence executor
└── touch.ts                  # untouched in this phase

e2e/harness/editor/
├── pointerTarget.ts          # reusable bounds-backed physical-action delegation
├── node.ts                   # accessible node resolution + PointerTargetActions
├── handles.ts                # accessible handle resolution + PointerTargetActions
├── viewport.ts               # bounds/point helpers only; no semantic pan alias
└── canvas.ts                 # canvas physical actions + visual comparison
```

Delete obsolete `webInputBinding.ts`, `macosInputBinding.ts`, and `wheel.ts` after their responsibilities have moved. Do not leave both old and new implementations.

### Task 1: Pure synchronized input sequence compiler

**Files:**
- Create: `e2e/harness/core/inputSequence.ts`
- Create: `e2e/tests/unit/inputSequence.test.ts`
- Reference only: `e2e/harness/core/inputBinding.ts`

- [ ] **Step 1: Write failing compiler tests**

Cover one action per source per tick, automatic pause padding, stable source order (`key`, `pointer`, `wheel`), immutable output, and derived required capabilities.

```ts
const sequence = compileInputSequence("shift-drag", [
  tick(keyDown("Shift"), pointerMove({ x: 100, y: 100 }, 120)),
  tick(pointerDown("left")),
  tick(pointerMove({ x: 300, y: 220 }, 400)),
  tick(pointerUp("left")),
  tick(keyUp("Shift")),
]);

assert.deepEqual(sequence.requiredCapabilities, ["pointer", "keyboard"]);
assert.deepEqual(sequence.sources.map((source) => source.actions.length), [5, 5]);
assert.equal(Object.isFrozen(sequence.sources[0]?.actions), true);
```

Add negative cases for:

- empty sequences;
- non-finite/negative coordinates or durations;
- relative data entering the protocol compiler;
- duplicate actions for one source in a tick;
- duplicate key/button down;
- key/button up without down;
- unreleased key/button at sequence end;
- unknown public button;
- wheel with both deltas zero.

- [ ] **Step 2: Run the focused test and confirm RED**

Run:

```bash
pnpm --filter=e2e exec tsx --test tests/unit/inputSequence.test.ts
```

Expected: FAIL because `inputSequence.ts` and its exports do not exist.

- [ ] **Step 3: Implement the immutable sequence model**

Define public physical names and protocol-only output separately:

```ts
export type PointerButton = "left" | "middle" | "right";
export type HeldKey = "Shift" | "Alt" | "Meta" | "Control" | "Space";
export type SequenceCapability = "pointer" | "keyboard" | "scrollWheel";

export interface InputSequence {
  readonly id: string;
  readonly requiredCapabilities: readonly SequenceCapability[];
  readonly sources: readonly SequenceInputSource[];
}
```

Represent construction as ordered ticks. Each tick may contain at most one action per source. Convert named buttons only in this compiler (`left=0`, `middle=1`, `right=2`). Map named keys through one exported key encoder shared later by `keyboard.ts`; do not duplicate WebdriverIO key constants.

Produce protocol key and wheel source types that support `pause`, without widening or changing the existing `InputBinding` types consumed by `touch.ts`. Validate pressed-state transitions while compiling, pad missing source actions with zero-duration W3C pauses, deeply freeze the result, and derive capabilities from emitted source kinds.

- [ ] **Step 4: Run focused tests and typecheck**

Run:

```bash
pnpm --filter=e2e exec tsx --test tests/unit/inputSequence.test.ts
pnpm --filter=e2e check-types
```

Expected: all focused tests PASS and TypeScript exits 0.

- [ ] **Step 5: Perform the day-zero audit and record progress**

Confirm `inputSequence.ts` imports no driver, editor, target, or platform module. Confirm `touch.ts` has no diff. Append the Task 1 result to `.superpowers/sdd/progress.md`.

- [ ] **Step 6: Commit**

```bash
git add e2e/harness/core/inputSequence.ts e2e/tests/unit/inputSequence.test.ts
git commit -m "feat(e2e): compile synchronized input sequences"
```

### Task 2: Motion profile, named gestures, and typed composer

**Files:**
- Create: `e2e/harness/core/pointerGeometry.ts`
- Create: `e2e/harness/core/motionProfile.ts`
- Create: `e2e/harness/core/inputComposer.ts`
- Create: `e2e/tests/unit/inputComposer.test.ts`
- Modify: `e2e/harness/core/gesture.ts`
- Modify: `e2e/harness/core/input.ts`
- Modify: `e2e/tests/unit/input.test.ts`
- Modify: `e2e/tests/unit/gesture.test.ts`

- [ ] **Step 1: Write failing motion-profile and gesture tests**

Lock one central profile:

```ts
assert.equal(APPROACH_DURATION_MS > 0, true);
assert.equal(dragDuration({ x: 0, y: 0 }, { x: 10, y: 0 }), DRAG_MIN_DURATION_MS);
assert.equal(dragDuration({ x: 0, y: 0 }, { x: 10_000, y: 0 }), DRAG_MAX_DURATION_MS);
assert.equal(dragDuration({ x: 0, y: 0 }, { x: 150, y: 0 }), 300);
```

Use `APPROACH_DURATION_MS = 120`, `DRAG_MS_PER_PIXEL = 2`, `DRAG_MIN_DURATION_MS = 180`, `DRAG_MAX_DURATION_MS = 900`, the existing `DOUBLE_CLICK_PAUSE_MS = 50`, `LONG_PRESS_HOLD_MS = 600`, and `WHEEL_SCROLL_DURATION_MS = 100`. These values keep motion visible without making the suite artificially slow.

Assert sequences for:

- pointer move/hover with no down/up;
- click, double click, right click, and long press;
- drag between arbitrary points and drag by delta;
- middle-button drag;
- Shift/Alt/Meta/Control/Space held for click, drag, and wheel;
- `dragThrough` with duration distributed by segment length;
- `dragAndCancel`, with Escape down/up before pointer up;
- modifier-wheel zoom.

- [ ] **Step 2: Run the focused tests and confirm RED**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/gesture.test.ts tests/unit/inputComposer.test.ts
```

Expected: FAIL because the new profile/composer and sequence-returning gestures do not exist.

- [ ] **Step 3: Implement the motion profile**

Keep all named-gesture timings in `motionProfile.ts`. Compute Euclidean path
length, reject non-finite points, round milliseconds, and clamp the complete
gesture duration. Do not expose timing overrides on named gesture options.

For `dragThrough`, first calculate and clamp one duration for the complete path,
then allocate that duration across segments in proportion to each segment's
length. Round with a remainder assigned to the final non-zero segment so segment
durations sum exactly to the clamped total. Do not clamp individual segments,
because per-segment minimums would destroy proportional timing and exceed the
global maximum.

- [ ] **Step 4: Extract pointer geometry without introducing an import cycle**

Move `Rect`, `RelativePoint`, `BoundsTarget`, `pointInBounds`, and their validation
to `pointerGeometry.ts`. Keep `input.ts` re-exports so existing consumers change
atomically. `inputComposer.ts` imports geometry directly from this focused module;
it must not import `input.ts`, because `input.ts` constructs the composer.

- [ ] **Step 5: Rebuild `gesture.ts` over the sequence compiler**

Every helper must return `InputSequence`, and every modifier combination must be one tick-aligned sequence. Use these option shapes:

```ts
export interface ModifierOptions {
  readonly whileHolding?: readonly HeldKey[];
}

export interface GestureOptions extends ModifierOptions {
  readonly button?: PointerButton;
}

export interface ClickOptions extends ModifierOptions {
  readonly at?: RelativePoint;
}

export interface BoundsDragOptions extends GestureOptions {
  readonly bounds: Rect;
  readonly from: RelativePoint;
  readonly to: RelativePoint;
}

export interface WheelOptions extends ModifierOptions {
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly at?: RelativePoint;
}
```

Deduplicate `whileHolding` and reject unsupported/duplicate keys before compilation. Named gestures must finish released.

- [ ] **Step 6: Keep current single-pointer callers type-safe during the refactor**

Update `input.ts` in the same task as `gesture.ts`. Add one generic helper that
accepts an `InputSequence`, requires exactly one pointer source, and passes that
source to the existing `InputBinding.perform`. Route the currently exposed
click/double-click/right-click/long-press/drag helpers through it. This is the
final single-pointer fallback later used by the unchanged touch binding, not a
deprecated API or forwarding alias; Task 4 stops selecting it for web/macOS.

Add a regression test that rejects a multi-source sequence at this boundary so
desktop modifier chords cannot be silently split or replayed source by source.

- [ ] **Step 7: Implement the typed composer**

Define a core-owned structural target so editor modules are not imported:

```ts
export interface BoundsTarget {
  bounds(): Promise<Rect>;
}

export interface InputComposer {
  movePointerTo(target: BoundsTarget, at?: RelativePoint): InputComposer;
  movePointerToViewport(point: Point): InputComposer;
  pointerDown(button?: PointerButton): InputComposer;
  pointerUp(button?: PointerButton): InputComposer;
  keyDown(key: string): InputComposer;
  keyUp(key: string): InputComposer;
  wheel(options: WheelOptions): InputComposer;
  pause(durationMs: number): InputComposer;
  perform(): Promise<void>;
}
```

The composer stores physical intents until `perform()`, resolves bounds once per referenced target, converts relative points through `pointerGeometry.ts`, compiles once, and invokes an injected sequence executor. It is single-use: a second `perform()` or adding steps after `perform()` fails before driver input. Exact pauses exist only here. It is constructed and unit-tested with an injected sequence executor in this task; Task 4 exposes it from `createInput` after sequence transports exist.

- [ ] **Step 8: Run focused tests and typecheck**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/inputSequence.test.ts tests/unit/gesture.test.ts tests/unit/inputComposer.test.ts tests/unit/input.test.ts
pnpm --filter=e2e check-types
```

Expected: PASS.

- [ ] **Step 9: Perform the day-zero audit and record progress**

Ensure there is one sequence-construction path, no `setTimeout`/sleep, no canvas semantic helper, and no platform import. Append Task 2 status.

- [ ] **Step 10: Commit**

```bash
git add e2e/harness/core/pointerGeometry.ts e2e/harness/core/motionProfile.ts e2e/harness/core/inputComposer.ts e2e/harness/core/gesture.ts e2e/harness/core/input.ts e2e/tests/unit/gesture.test.ts e2e/tests/unit/inputComposer.test.ts e2e/tests/unit/input.test.ts
git commit -m "feat(e2e): compose human input gestures"
```

### Task 3: Sequence transport resolution, BiDi, and Mac2

**Files:**
- Create: `e2e/harness/core/inputTransport.ts`
- Create: `e2e/harness/core/webInputTransport.ts`
- Create: `e2e/harness/core/macosInputTransport.ts`
- Create: `e2e/tests/unit/inputTransport.test.ts`
- Modify: `e2e/harness/core/adapters.ts`
- Modify: `e2e/tests/unit/adapters.test.ts`

- [ ] **Step 1: Write failing resolver contract tests**

Prove:

- a pointer+keyboard+wheel sequence resolves once to `web-bidi` on web;
- the same sequence resolves once to `macos-w3c` on macOS;
- missing capability fails with `CapabilityUnavailableError`;
- different adapter keys for sources fail before driver access;
- `appium-touch` is absent from the sequence-transport registry;
- a sequence cannot be split across transports.

Test the generic rule, not an `if (target.id === "ios-simulator")` branch.

- [ ] **Step 2: Write failing transport/cleanup tests**

For web, assert one call:

```ts
await driver.inputPerformActions({ context, actions: sequence.sources });
await driver.inputReleaseActions({ context });
```

For macOS, assert one call:

```ts
await driver.performActions(sequence.sources);
await driver.releaseActions();
```

Both must release after success and after perform failure. If perform and release both fail, preserve the perform error as primary and attach the cleanup failure as diagnostic cause/evidence. If only release fails, fail with the release error.

- [ ] **Step 3: Run the focused tests and confirm RED**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/inputTransport.test.ts tests/unit/adapters.test.ts
```

Expected: FAIL because the sequence transport boundary is absent.

- [ ] **Step 4: Implement the transport registry and resolver**

```ts
export interface InputSequenceTransport {
  readonly key: "web-bidi" | "macos-w3c";
  perform(sequence: InputSequence): Promise<void>;
}

export type SequenceInputAdapterKey = Extract<
  InputAdapterKey,
  "web-bidi" | "macos-w3c"
>;

const SEQUENCE_TRANSPORTS = {
  "web-bidi": createWebInputTransport,
  "macos-w3c": createMacosInputTransport,
} satisfies Record<SequenceInputAdapterKey, InputSequenceTransportFactory>;
```

Resolve every `sequence.requiredCapabilities` through `inputAdapterKey`, require one unique key, then require that key to exist in `SEQUENCE_TRANSPORTS`. Do not register `appium-touch` and do not modify future target definitions.

- [ ] **Step 5: Implement web and macOS last-mile senders**

Move the existing top-level BiDi context validation into `webInputTransport.ts`. Send all sources in one request without transforming tick order. In `macosInputTransport.ts`, call raw `performActions` with all serialized sources; do not loop through `driver.action(...).perform()` one source at a time and do not use `macos: click` for canvas coordinates.

- [ ] **Step 6: Run focused and full unit tests**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/inputTransport.test.ts tests/unit/adapters.test.ts
pnpm --filter=e2e test:unit
pnpm --filter=e2e check-types
```

Expected: PASS; existing input still uses old bindings until Task 4, but the new transport contract is independently green.

- [ ] **Step 7: Perform the day-zero audit and record progress**

Confirm protocol differences exist only in the two transport files and the registry is total for eligible backends. Record Task 3 status and explicitly note that Task 4 removes the superseded bindings.

- [ ] **Step 8: Commit**

```bash
git add e2e/harness/core/inputTransport.ts e2e/harness/core/webInputTransport.ts e2e/harness/core/macosInputTransport.ts e2e/harness/core/adapters.ts e2e/tests/unit/inputTransport.test.ts e2e/tests/unit/adapters.test.ts
git commit -m "feat(e2e): execute sequences through platform transports"
```

### Task 4: Integrate the public core input API and separate control activation

**Files:**
- Create: `e2e/harness/core/controlActivation.ts`
- Modify: `e2e/harness/core/input.ts`
- Modify: `e2e/harness/core/keyboard.ts`
- Modify: `e2e/tests/unit/input.test.ts`
- Modify: `e2e/tests/unit/keyboard.test.ts`
- Modify: `e2e/tests/unit/futureTargets.test.ts` only where existing generic contracts need updated expectations
- Delete: `e2e/harness/core/webInputBinding.ts`
- Delete: `e2e/harness/core/macosInputBinding.ts`
- Delete: `e2e/harness/core/wheel.ts`
- Must not modify: `e2e/harness/core/touch.ts`

- [ ] **Step 1: Write failing public input tests**

Specify this day-zero core surface:

```ts
interface PointerInput {
  clickControl(element: WebdriverIO.Element): Promise<void>;
  movePointerTo(bounds: Rect, at?: RelativePoint): Promise<void>;
  clickBounds(bounds: Rect, options?: ClickOptions): Promise<void>;
  doubleClick(bounds: Rect, options?: ClickOptions): Promise<void>;
  rightClick(bounds: Rect, options?: ClickOptions): Promise<void>;
  longPress(bounds: Rect, options?: ClickOptions): Promise<void>;
  dragBounds(options: BoundsDragOptions): Promise<void>;
  dragBoundsBy(bounds: Rect, delta: Point, options?: GestureOptions): Promise<void>;
  dragBoundsThrough(bounds: Rect, points: readonly RelativePoint[], options?: GestureOptions): Promise<void>;
  dragBoundsAndCancel(bounds: Rect, destination: DragDestination, options?: GestureOptions): Promise<void>;
  wheel(bounds: Rect, options: WheelOptions): Promise<void>;
  pinch(bounds: Rect, scale?: number): Promise<void>;
  sequence(): InputComposer;
}
```

Assert `clickBounds(bounds, { whileHolding: ["Shift"] })`, Space-drag, middle drag, modifier wheel, hover, multi-segment drag, and cancel all send exactly one compiled sequence. Assert ordinary mouse click on macOS now uses W3C pointer actions, not coordinate `macos: click`.

- [ ] **Step 2: Write failing control-activation tests**

Prove ordinary controls remain separate:

- web control click uses a BiDi physical pointer sequence;
- macOS control click uses `driver.execute("macos: click", { elementId })`;
- the touch binding's existing `performControlClick` remains usable through generic adapter composition;
- no canvas/node/handle action can enter `controlActivation.ts`.

- [ ] **Step 3: Run focused tests and confirm RED**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/input.test.ts tests/unit/keyboard.test.ts
```

Expected: FAIL on missing methods and old single-source behavior.

- [ ] **Step 4: Rebuild `createInput` as the composition root**

Use one injected executor for named gestures and the composer. If the resolved adapter key has a sequence transport, execute the whole sequence there. Otherwise, only an existing single-pointer gesture may be replayed through the unchanged `InputBinding`; reject composer/chord/wheel use with a typed unavailable-input error. This rule is adapter-key based and must not mention a mobile platform id.

Keep `pinch` delegated through the existing `multiTouch` capability and `InputBinding.pinch`. Do not change its descriptor or tests.

- [ ] **Step 5: Move keyboard and wheel construction to sequences**

`Keyboard.press` and `Keyboard.type` compile through the same executor. Keep chord parsing in one place and reuse the key encoder from Task 1. Move wheel source construction into `gesture.ts` or `inputSequence.ts`, then delete `wheel.ts`; do not retain forwarding aliases.

- [ ] **Step 6: Implement focused control activation and remove old bindings**

Create a total adapter-keyed control activator. Delete `webInputBinding.ts` and `macosInputBinding.ts` after all web/mac responsibilities are owned by the sequence transports and control activation. Keep `inputBinding.ts` because `touch.ts` still actively implements it.

- [ ] **Step 7: Run all core tests and prove touch stayed untouched**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/inputSequence.test.ts tests/unit/inputComposer.test.ts tests/unit/gesture.test.ts tests/unit/inputTransport.test.ts tests/unit/input.test.ts tests/unit/keyboard.test.ts tests/unit/futureTargets.test.ts
pnpm --filter=e2e test:unit
pnpm --filter=e2e check-types
git diff --exit-code HEAD -- e2e/harness/core/touch.ts
```

Expected: PASS and no `touch.ts` diff.

- [ ] **Step 8: Perform the day-zero audit and record progress**

Search for obsolete imports and source-at-a-time desktop execution:

```bash
rg -n "webInputBinding|macosInputBinding|driver\.action\(|\.perform\(source\)|macos: click" e2e/harness/core
```

Expected: `macos: click` appears only in control activation; `driver.action` appears only in untouched touch input if required. Record Task 4 status.

- [ ] **Step 9: Commit**

```bash
git add -A e2e/harness/core e2e/tests/unit/input.test.ts e2e/tests/unit/keyboard.test.ts e2e/tests/unit/futureTargets.test.ts
git commit -m "refactor(e2e): unify physical input API"
```

### Task 5: Trace the actual synchronized input and align failure artifacts

**Files:**
- Modify: `e2e/harness/core/actionTrace.ts`
- Modify: `e2e/harness/core/inputTransport.ts`
- Modify: `e2e/harness/core/input.ts`
- Modify: `e2e/harness/core/artifacts.ts`
- Modify: `e2e/harness/core/artifactManifest.ts`
- Modify: `e2e/tests/unit/input.test.ts`
- Modify: `e2e/tests/unit/artifacts.test.ts`
- Modify: `e2e/tests/unit/artifactManifest.test.ts`

- [ ] **Step 1: Write failing trace and artifact tests**

Require each entry to capture what was actually sent:

```ts
interface InputActionTraceEntry {
  readonly id: string;
  readonly gesture: PhysicalGestureName | "sequence";
  readonly transport: InputAdapterKey;
  readonly sources: readonly SequenceInputSource[];
  readonly geometry: readonly Point[];
  readonly durationMs: number;
  readonly heldKeys: readonly string[];
  readonly outcome: "succeeded" | "failed";
  readonly error?: ActionFailure;
  readonly cleanupError?: ActionFailure;
}
```

Preserve the existing pinch trace as a separate union member. Assert deep snapshots cannot be mutated, perform+cleanup errors are both diagnosable, and the trace matches the exact multi-source request.

Rename failure evidence from pointer-only terminology:

- `pointer-actions.json` → `input-actions.json`;
- manifest file kind `pointer-actions` → `input-actions`;
- manifest property `pointerActions` → `inputActions`.

No reader/migration alias is required because this pre-production artifact format is generated per run.

- [ ] **Step 2: Run focused tests and confirm RED**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/input.test.ts tests/unit/artifacts.test.ts tests/unit/artifactManifest.test.ts
```

Expected: FAIL on the old semantic geometry trace and pointer-only artifact names.

- [ ] **Step 3: Implement sequence-owned tracing**

Assign the sequence id before transport execution. Record resolved viewport geometry and the immutable compiled sources, not editor claims such as “selected” or “moved.” Preserve the primary driver error and attach cleanup failure separately. Keep assertion results outside the input trace.

- [ ] **Step 4: Update artifact collection and manifest atomically**

Update writer, manifest assembler, expected file inventories, JSON tests, and documentation strings together. Do not support both old and new filenames.

- [ ] **Step 5: Run focused/full tests and typecheck**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/input.test.ts tests/unit/artifacts.test.ts tests/unit/artifactManifest.test.ts
pnpm --filter=e2e test:unit
pnpm --filter=e2e check-types
```

Expected: PASS.

- [ ] **Step 6: Perform the day-zero audit and record progress**

```bash
rg -n "pointer-actions|pointerActions" e2e --glob '!artifacts/**'
```

Expected: no source references. Record Task 5 status.

- [ ] **Step 7: Commit**

```bash
git add e2e/harness/core/actionTrace.ts e2e/harness/core/inputTransport.ts e2e/harness/core/input.ts e2e/harness/core/artifacts.ts e2e/harness/core/artifactManifest.ts e2e/tests/unit/input.test.ts e2e/tests/unit/artifacts.test.ts e2e/tests/unit/artifactManifest.test.ts
git commit -m "refactor(e2e): record complete input sequences"
```

### Task 6: Expose one physical editor API through bounds-backed delegation

**Files:**
- Create: `e2e/harness/editor/pointerTarget.ts`
- Modify: `e2e/harness/editor/node.ts`
- Modify: `e2e/harness/editor/handles.ts`
- Modify: `e2e/harness/editor/viewport.ts`
- Modify: `e2e/harness/editor/canvas.ts`
- Modify: `e2e/harness/editor/editor.ts`
- Modify: `e2e/harness/index.ts`
- Modify: `e2e/tests/unit/_fakeInput.ts`
- Modify: `e2e/tests/unit/editor-api.types.test.ts`
- Modify: `e2e/tests/unit/editor-node.test.ts`
- Modify: `e2e/tests/unit/editor-handles.test.ts`
- Modify: `e2e/tests/unit/editor-viewport.test.ts`
- Modify: `e2e/tests/editor/viewport.e2e.ts`
- Modify: other E2E specs only for mechanical `click({ at })` call-site updates

- [ ] **Step 1: Write failing exact-surface type tests**

Define a common physical surface:

```ts
interface PointerTargetActions {
  movePointerTo(at?: RelativePoint): Promise<void>;
  click(options?: ClickOptions): Promise<void>;
  doubleClick(options?: ClickOptions): Promise<void>;
  rightClick(options?: ClickOptions): Promise<void>;
  longPress(options?: ClickOptions): Promise<void>;
  drag(options: Omit<BoundsDragOptions, "bounds">): Promise<void>;
  dragBy(delta: Point, options?: GestureOptions): Promise<void>;
  dragThrough(points: readonly RelativePoint[], options?: GestureOptions): Promise<void>;
  dragAndCancel(destination: DragDestination, options?: GestureOptions): Promise<void>;
  wheel(options: WheelOptions): Promise<void>;
}
```

`EditorNode`, `EditorHandle`, and `CanvasHarness` extend this plus `bounds`.
`CanvasHarness` additionally exposes `point` and `matchVisual`. `drag` and
`wheel` are the same physical method names on every bounds-backed target.
`drag` requires explicit relative `from` and `to` points; `dragBy` starts at the
target center, and `wheel.at` defaults to the center. `Harness` exposes the same
`input` instance used by `app` and `editor`.

Reject product/backdoor names in the type test: `moveNode`, `selectNode`, `marqueeSelect`, `panCanvas`, `toggleInSelection`, `dispatch`, and `command`.

- [ ] **Step 2: Run editor tests and confirm RED**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/editor-api.types.test.ts tests/unit/editor-node.test.ts tests/unit/editor-handles.test.ts tests/unit/editor-viewport.test.ts
```

Expected: FAIL because the common physical surface and new methods are absent.

- [ ] **Step 3: Implement `createPointerTarget`**

Accept only an async bounds resolver and `PointerInput`. Each method resolves current bounds once and delegates to core. Keep accessibility lookup in node/handle/canvas modules; keep gesture construction in core. This eliminates repeated delegation without creating an editor command abstraction.

- [ ] **Step 4: Rebuild node, handle, canvas, and viewport surfaces**

Use `createPointerTarget` for all three. Remove `CanvasViewport.pan` and update
the existing `e2e/tests/editor/viewport.e2e.ts` calls in this same step to
`canvas.wheel({ deltaX, deltaY })`, so Task 6 typecheck stays green. Later Task 7
adds middle-button and Space-drag coverage. Keep `point(relative)` as geometry,
not an action. Update existing point-specific calls from
`node.click({ x, y })` to `node.click({ at: { x, y } })` without a compatibility
overload.

- [ ] **Step 5: Expose `input` from `createHarness`**

Return `{ app, editor, input, target, execution }` and pass that one input instance into app/editor construction. Update tests that redundantly call `createInput(target)` when they can consume `input`; direct `createInput` remains available for core unit tests.

- [ ] **Step 6: Update fakes and delegation tests**

The recording fake must record method, bounds, options, and paths. Assert node/handle/canvas all delegate to the same core methods and re-resolve accessibility bounds before every action.

- [ ] **Step 7: Run all unit tests and typecheck**

```bash
pnpm --filter=e2e exec tsx --test tests/unit/editor-api.types.test.ts tests/unit/editor-node.test.ts tests/unit/editor-handles.test.ts tests/unit/editor-viewport.test.ts
pnpm --filter=e2e test:unit
pnpm --filter=e2e check-types
```

Expected: PASS.

- [ ] **Step 8: Perform the day-zero audit and record progress**

```bash
rg -n "target\.(id|os)|isBidi|appium|inputPerformActions|performActions" e2e/harness/editor
rg -n "marqueeSelect|panCanvas|toggleInSelection|\.pan\(" e2e/harness e2e/tests
```

Expected: no platform/protocol branch in editor and no removed semantic aliases. Record Task 6 status.

- [ ] **Step 9: Commit**

```bash
git add e2e/harness/editor e2e/harness/index.ts e2e/tests/unit e2e/tests/editor e2e/tests/app e2e/tests/renderer e2e/tests/performance e2e/tests/future
git commit -m "feat(e2e): expose physical editor actions"
```

### Task 7: Prove current canvas behaviors with real user input

**Files:**
- Modify: `e2e/tests/editor/selection.e2e.ts`
- Modify: `e2e/tests/editor/viewport.e2e.ts`
- Modify: `e2e/tests/editor/transforms.e2e.ts`
- Modify: `e2e/tests/editor/handles.e2e.ts` if modifier-transform proof belongs with handles
- Modify: `e2e/config/suites.ts` only if an existing explicit spec override must be updated
- Add reviewed baselines under: `e2e/baselines/web-chromium-wasm/**` and `e2e/baselines/macos-metal/**` only for the hover visual proof

- [ ] **Step 1: Replace the Shift-click skip with a real assertion**

```ts
const primary = await editor.node("Primary handle rect");
const secondary = await editor.node("Secondary handle ellipse");
await primary.click();
await secondary.click({ whileHolding: ["Shift"] });
expect(await editor.selectedNames()).toEqual([
  "Primary handle rect",
  "Secondary handle ellipse",
]);
```

Also prove Alt-click drill bypass on `all-node-types` using the existing accessible selection oracle. Do not add an editor-semantic helper.

- [ ] **Step 2: Replace the marquee skip with an arbitrary-origin drag**

Use `editor.canvas.drag({ from, to, whileHolding? })` from verified empty fixture space across both fixture objects. Assert the final accessible selection, not merely successful input. Add a Shift-marquee union assertion only if it reuses the same deterministic fixture and stays readable.

- [ ] **Step 3: Add hover/move proof**

Move to a named node without clicking, assert selection remains unchanged, and compare the renderer-specific canvas hover visual. Apply the deterministic visual profile first. Generate web/WASM and macOS/Metal baselines explicitly and review them; do not share one renderer baseline.

- [ ] **Step 4: Replace viewport semantic pan calls and enable zoom**

Keep the existing world-position plus screen-bounds oracle. Cover:

- `canvas.wheel({ deltaX, deltaY })` pan;
- `canvas.dragBy(delta, { button: "middle" })` pan;
- `canvas.dragBy(delta, { whileHolding: ["Space"] })` pan;
- `canvas.wheel({ deltaY: -120, whileHolding: ["Meta"] })` zoom.

For zoom, assert world X/Y stay unchanged while the selected node's accessible width/height change in the expected direction. The product uses `hasMod`, so Meta is correct on the current macOS-hosted web and native targets.

- [ ] **Step 5: Enable drag-cancel and multi-segment movement**

```ts
await rectangle.dragAndCancel({ by: { x: 90, y: 60 } });
await editor.waitForPosition({ x: 200, y: 200 });

await rectangle.dragThrough([
  { x: 0.5, y: 0.5 },
  { x: 0.8, y: 0.6 },
  { x: 0.9, y: 0.8 },
]);
```

Assert the final position after `dragThrough`. Add a Shift-held drag assertion showing the product's axis lock, and an Alt-held handle drag only if the existing property oracle makes its center-resize outcome deterministic.

- [ ] **Step 6: Typecheck the behavior suite before live execution**

```bash
pnpm --filter=e2e check-types
```

Expected: PASS and no input-capability skip remains for Shift-click, marquee, zoom, or drag cancel.

- [ ] **Step 7: Perform the day-zero audit and record progress**

Confirm every action is named after physical input, every assertion observes public accessibility/visual state, and no test calls renderer/editor internals. Record Task 7 as implementation-complete but live-unverified until Task 8.

- [ ] **Step 8: Commit**

```bash
git add e2e/tests/editor e2e/config/suites.ts e2e/baselines
git commit -m "test(e2e): cover compound canvas input"
```

### Task 8: Live web and packaged macOS proof

**Files:**
- Modify only if a real protocol defect is found: transport/gesture files and their tests
- Modify: `.superpowers/sdd/progress.md` (ignored handoff record)

- [ ] **Step 1: Build once and run focused web specs visibly**

```bash
pnpm e2e:build:web
pnpm --filter=e2e exec wdio run config/wdio.web.ts --spec tests/editor/selection.e2e.ts
pnpm --filter=e2e exec wdio run config/wdio.web.ts --spec tests/editor/viewport.e2e.ts
pnpm --filter=e2e exec wdio run config/wdio.web.ts --spec tests/editor/transforms.e2e.ts
```

Expected: all focused cases PASS in headed Chrome. Visually confirm approach and drag movement are continuous, not teleport-then-wait. If a failure occurs, use `superpowers:systematic-debugging`, add a failing unit regression first, and fix the shared compiler/transport rather than special-casing the spec.

- [ ] **Step 2: Generate/review the web hover baseline if missing**

```bash
pnpm --filter=e2e exec wdio run config/wdio.web.ts --spec tests/editor/selection.e2e.ts --update-visual-baseline
```

Inspect actual/expected output, then rerun without the update flag and require PASS.

- [ ] **Step 3: Build the packaged app and run focused Mac2 specs**

```bash
pnpm e2e:build:macos
pnpm --filter=e2e exec wdio run config/wdio.macos.ts --spec tests/editor/selection.e2e.ts
pnpm --filter=e2e exec wdio run config/wdio.macos.ts --spec tests/editor/viewport.e2e.ts
pnpm --filter=e2e exec wdio run config/wdio.macos.ts --spec tests/editor/transforms.e2e.ts
```

Expected: all focused cases PASS through Appium Mac2. Confirm macOS canvas click/drag uses W3C Actions and ordinary preferences/fixture buttons still use element-scoped `macos: click`.

- [ ] **Step 4: Generate/review the macOS hover baseline if missing**

```bash
pnpm --filter=e2e exec wdio run config/wdio.macos.ts --spec tests/editor/selection.e2e.ts --update-visual-baseline
```

Review and rerun without update.

- [ ] **Step 5: Run the full current-target gates**

```bash
pnpm --filter=e2e test:unit
pnpm --filter=e2e check-types
pnpm --filter=e2e test:web:full
pnpm --filter=e2e test:macos:full
```

Expected: all non-future web and macOS tests PASS. Future/red product specs remain governed by their existing suite and are not converted to false greens.

- [ ] **Step 6: Controlled failure evidence proof**

Temporarily make one compound input assertion fail, run it once on web and once on macOS, and inspect `input-actions.json` plus the manifest. Confirm it contains synchronized sources, held modifiers, geometry, transport, outcome, and cleanup diagnostics. Restore the assertion and rerun green before committing anything.

- [ ] **Step 7: Perform the day-zero audit and record complete evidence**

Append exact browser/Appium versions, commands, counts, visual observations, baseline paths, and controlled-failure artifact paths to `.superpowers/sdd/progress.md`. If any behavior is not proven, mark it honestly rather than claiming the phase complete.

- [ ] **Step 8: Commit any regression fixes or reviewed baselines**

Use focused conventional commits. Do not bundle unrelated generated artifacts.

### Task 9: Documentation alignment and final verification

**Files:**
- Modify: `e2e/README.md`
- Modify: `e2e/harness/README.md`
- Modify: `docs/superpowers/plans/2026-07-19-human-input-primitives.md`
- Modify: `docs/superpowers/plans/2026-07-15-cross-platform-e2e-canvas-accessibility.md` only for truthful permanent status references
- Modify: `.superpowers/sdd/progress.md` (ignored handoff record)

- [ ] **Step 1: Update authoring documentation**

Document:

- the one public physical API with real examples;
- `click({ at?, whileHolding? })`, drag variants, hover, wheel, and composer;
- why BiDi and Mac2 have private last-mile implementations;
- why native control activation is separate;
- motion timing and prohibition on fixed sleeps;
- trace/artifact shape and `input-actions.json`;
- current support: web + macOS only;
- existing touch/pinch boundary and explicit absence of new iOS work;
- how to add a future sequence transport without adding gesture adapters.

Remove stale examples using `canvas.pan`, old binding names, pointer-only artifacts, or semantic canvas helpers. README is current documentation, not migration history.

- [ ] **Step 2: Mark this plan truthfully**

Check every completed checkbox only after its evidence exists. Record any remaining human/device proof explicitly; do not mark it complete from unit tests alone.

- [ ] **Step 3: Run final static and behavioral verification**

```bash
pnpm --filter=e2e test:unit
pnpm --filter=e2e check-types
pnpm exec prettier --check "e2e/**/*.{ts,md}" "docs/superpowers/**/*.{md}"
rg -n "webInputBinding|macosInputBinding|pointer-actions|pointerActions|canvas\.pan|marqueeSelect|panCanvas|toggleInSelection" e2e docs/superpowers/plans/2026-07-19-human-input-primitives.md
git diff --check
git status --short
```

Expected: tests/typecheck/format PASS; static search returns no obsolete implementation references except clearly labeled historical research if intentionally retained.

- [ ] **Step 4: Request final architectural code review**

Use `superpowers:requesting-code-review`. Ask the reviewer specifically to check:

- tick synchronization and pressed-state cleanup;
- BiDi/Mac2 protocol fidelity;
- touch isolation;
- no product-command action path;
- no platform branching outside composition/transports;
- no duplicate or semantic helper API;
- trace accuracy;
- day-zero naming and deleted obsolete code.

Resolve findings with TDD and rerun the complete verification.

- [ ] **Step 5: Record final handoff and commit docs**

Append final commit range, verification counts, live target evidence, and next future-platform boundary to `.superpowers/sdd/progress.md`.

```bash
git add -f docs/superpowers/plans/2026-07-19-human-input-primitives.md docs/superpowers/plans/2026-07-15-cross-platform-e2e-canvas-accessibility.md
git add e2e/README.md e2e/harness/README.md
git commit -m "docs(e2e): document human input architecture"
```

## Completion definition

The plan is complete only when all of the following are true:

- one author-facing physical API drives web and macOS;
- a modifier plus pointer/wheel action is sent as one synchronized request;
- named gestures and the composer share one compiler;
- canvas clicks on macOS use W3C Actions, while native controls retain element activation;
- touch/pinch code remains unchanged;
- Shift-click, marquee, hover, middle/Space pan, modifier-wheel zoom, multi-segment drag, and Escape cancel have real product-state proof;
- focused and full web/macOS runs pass;
- failure evidence records the exact synchronized sequence;
- no obsolete binding, semantic alias, compatibility shim, or iOS-specific implementation remains;
- every phase has a truthful progress record and a day-zero architecture audit.
