# Human Input Primitives Design

## Goal

Give E2E scenarios one cross-platform API for driving the application as a
person would: moving a pointer, pressing and releasing buttons and keys,
scrolling, and composing those actions concurrently. The API must cover the
real canvas interactions used by the product on web and macOS without naming
helpers after product outcomes.

This work extends the existing E2E harness. It does not add broad product E2E
coverage. It adds the input primitives, verifies representative canvas flows,
and converts the existing skipped input cases that these primitives unblock.

## Scope

The implementation and live verification targets are:

- Chromium web through WebDriver BiDi;
- the packaged macOS application through Appium Mac2 and W3C Actions.

The design keeps platform transport behind a capability-selected boundary so a
future touch implementation can be added without changing scenarios or gesture
construction. This phase adds no iOS-only functions, transports, configuration,
or tests. It also adds no compatibility or migration layer.

The existing multi-touch `pinch` path is not part of this change. It remains a
separate capability and transport because a synchronized two-finger gesture is
not a mouse-keyboard-wheel chord. The existing Appium touch binding and its
contract tests are left unchanged. The shared `longPress` name remains because
it already describes a physical action; it uses the new sequence path on web
and macOS without requiring touch-specific work in this phase.

## Design principles

### Describe physical actions, not canvas outcomes

The shared API uses names a person would use for their input:

- `click`, `doubleClick`, and `rightClick`;
- `movePointerTo`;
- `drag` and `dragBy`;
- `dragThrough`;
- `dragAndCancel`;
- `wheel`;
- keyboard presses and typing.

It does not add helpers such as `marqueeSelect`, `panCanvas`,
`toggleInSelection`, or `duplicateNode`. Those are product interpretations of
physical input and belong in the scenario description, not in the input layer.

Only genuinely repeated physical sequences receive named helpers. Existing
primitive names are reused directly: for example, `doubleClick` is not wrapped
in a second alias.

### Drive public input paths

Assertions may use accessibility state, screenshots, or other diagnostic
oracles, but actions are delivered through the same pointer, keyboard, and wheel
paths available to a person. The input layer must not invoke editor commands,
mutate stores, call canvas internals, or set application state directly.

### Keep one scenario API

Tests, editor objects, gesture construction, validation, timing, tracing, and
error behavior are shared. A scenario never selects BiDi or Mac2 and never
branches merely to perform the same physical action on another host.

Only the final protocol transmission differs:

```text
scenario/editor object
        -> shared physical gesture
        -> shared synchronized input sequence
        -> performInputSequence()
             -> WebDriver BiDi on web
             -> W3C Actions through Appium Mac2 on macOS
```

## Public API

Editor objects remain the convenient entry point. Representative usage is:

```ts
await editor.node("Card").click();
await editor.node("Card").doubleClick();
await editor.node("Card").movePointerTo();
await editor.node("Secondary card").click({ whileHolding: ["Shift"] });

await editor.node("Card").dragBy(
  { x: 160, y: 80 },
  { whileHolding: ["Alt"] },
);

await editor.canvas.drag({
  from: { x: 0.1, y: 0.1 },
  to: { x: 0.65, y: 0.55 },
  whileHolding: ["Shift"],
});

await editor.canvas.dragBy(
  { x: 180, y: 60 },
  { button: "middle" },
);

await editor.canvas.dragBy(
  { x: 180, y: 60 },
  { whileHolding: ["Space"] },
);

await editor.canvas.wheel({
  deltaY: -120,
  at: { x: 0.5, y: 0.5 },
  whileHolding: ["Meta"],
});
```

Node-relative and canvas-relative points remain normalized to the target bounds
from `0` to `1`; raw transport coordinates remain non-negative viewport pixels.
Public pointer buttons are named `left`, `middle`, and `right`. The compiler
alone maps them to protocol button numbers.

Options describe only physical input: start/end points, delta, button, keys held
during the action, and, where behavior inherently depends on it, a hold. They do
not contain editor concepts.

The intended shared signatures are:

```ts
type PointerButton = "left" | "middle" | "right";
type HeldKey = "Shift" | "Alt" | "Meta" | "Control" | "Space";

interface GestureOptions {
  readonly button?: PointerButton;
  readonly whileHolding?: readonly HeldKey[];
}

interface ClickOptions {
  readonly at?: RelativePoint;
  readonly whileHolding?: readonly HeldKey[];
}

type DragDestination =
  | Readonly<{ to: RelativePoint }>
  | Readonly<{ by: Point }>;

interface PointerActions {
  movePointerTo(point?: RelativePoint): Promise<void>;
  click(options?: ClickOptions): Promise<void>;
  doubleClick(options?: ClickOptions): Promise<void>;
  rightClick(options?: ClickOptions): Promise<void>;
  longPress(options?: ClickOptions): Promise<void>;
  drag(options: {
    readonly from: RelativePoint;
    readonly to: RelativePoint;
    readonly button?: PointerButton;
    readonly whileHolding?: readonly HeldKey[];
  }): Promise<void>;
  dragBy(delta: Point, options?: GestureOptions): Promise<void>;
  dragThrough(
    points: readonly RelativePoint[],
    options?: GestureOptions,
  ): Promise<void>;
  dragAndCancel(
    destination: DragDestination,
    options?: GestureOptions,
  ): Promise<void>;
  wheel(options: {
    readonly deltaX?: number;
    readonly deltaY?: number;
    readonly at?: RelativePoint;
    readonly whileHolding?: readonly HeldKey[];
  }): Promise<void>;
}
```

The concrete node and canvas surfaces may narrow whether a destination is a
relative point or a pixel delta, but must keep these method names and option
meanings. `dragThrough` requires at least two ordered points. `dragAndCancel`
uses the discriminating `to` or `by` property rather than guessing from an
ambiguous `{ x, y }` object. It always presses and releases Escape while the
pointer button is still down, then releases the pointer button; its caller
cannot reorder that named gesture.

### Escape hatch for uncommon physical sequences

The harness also exposes one typed composer for sequences that do not deserve a
named helper. Its vocabulary is deliberately small:

```ts
await input.sequence()
  .movePointerTo(canvas, { x: 0.2, y: 0.2 })
  .keyDown("Shift")
  .pointerDown("left")
  .movePointerTo(canvas, { x: 0.5, y: 0.4 })
  .keyDown("Escape")
  .keyUp("Escape")
  .pointerUp("left")
  .keyUp("Shift")
  .perform();
```

The composer represents physical actions only: pointer movement, pointer
down/up, key down/up, wheel movement, and an explicit protocol pause. It is not
a second editor command language. Named gestures compile through this same
composer rather than implementing parallel execution paths.

## Synchronized sequence model

Web and macOS gain an `InputSequenceTransport` contract that accepts all
participating sources at once. It replaces the single-source contract for those
two backends only. The existing `InputBinding.perform(source)` contract remains
the active, unchanged touch/multi-touch boundary implemented by `touch.ts`.

A compiled desktop sequence contains pointer, keyboard, and wheel sources
aligned into W3C action ticks.

For example, Shift-drag compiles conceptually as:

| Tick | Keyboard source | Pointer source |
| --- | --- | --- |
| 1 | Shift down | approach start |
| 2 | pause | left button down |
| 3 | pause | move to destination |
| 4 | pause | left button up |
| 5 | Shift up | pause |

The exact tick normalization belongs to a pure compiler. Shorter sources are
padded with zero-duration protocol pauses. The complete set of sources is sent
in one protocol request, ensuring modifiers stay held during pointer or wheel
actions instead of being performed before or after them.

`dragThrough` emits several pointer moves while the button remains down.
`dragAndCancel` presses Escape before pointer release and releases every held
input afterward. Hover uses a pointer move without a button transition.

## Motion and timing

Named gestures use one central motion profile. Normal tests do not tune timing
case by case.

- Approaching an interaction point has a visible, non-zero duration rather than
  teleporting the virtual pointer.
- Drag duration derives from path length and is clamped to central minimum and
  maximum values.
- `dragThrough` distributes the duration across its segments according to their
  lengths.
- Double-click gaps and long-press holds use deterministic protocol pauses.
- Any exact pause required by an unusual protocol-level scenario is available
  only through the composer.

All waiting that is part of an input gesture is encoded as a W3C action pause.
It is never implemented with an out-of-band sleep. State assertions continue to
use condition-based waits after the gesture.

## Architecture

### Physical gesture layer

This layer owns the public names, option types, central motion profile, and
construction of physical sequences. It knows bounds and coordinates but does
not know about BiDi, Appium, canvas state, selection rules, or renderer
internals.

### Sequence compiler

A pure module validates the ordered physical steps, tracks pressed buttons and
keys, converts public buttons and keys to protocol values, synchronizes sources
into ticks, and returns immutable W3C-shaped input sources.

It rejects:

- non-finite coordinates, deltas, and durations;
- negative viewport coordinates or durations;
- relative coordinates outside `0..1`;
- duplicate key or button down actions;
- key or button up actions without a matching down;
- a sequence that would finish with held input unless the named gesture
  deliberately compiles its cleanup into the sequence;
- an empty sequence.

### Input transport

There is one internal `performInputSequence()` facade. It receives an immutable
compiled sequence and selects one registered `InputSequenceTransport` from the
target's input capabilities.

Before selection, the sequence declares the capabilities used by its sources:
`pointer`, `keyboard`, and/or `scrollWheel`. Resolution requires the target to
declare every capability and requires all of their registered input adapter keys
to be identical. Web therefore resolves the complete chord to `web-bidi`, and
macOS resolves it to `macos-w3c`. A mismatch is a target-registration error
raised before driver execution; the facade never splits one synchronized
sequence across backends. The registry contract tests prove this invariant for
every target allowed to use the composer.

Sequence transports are registered explicitly. This phase registers only
`web-bidi` and `macos-w3c`; `appium-touch` is not a sequence transport. The
composer and newly sequence-dependent options are eligible only when the
resolved adapter key exists in that registry. An unsupported target fails with
a typed unavailable-input error before a driver call. This eligibility rule is
generic and contains no iOS target branch.

The web transport sends every source together through BiDi
`inputPerformActions`, then calls `inputReleaseActions`. The macOS transport
sends the same synchronized sources through classic W3C `performActions` as
supported by Appium Mac2, then releases actions. Both preserve the primary
execution error if cleanup also fails.

The protocol-specific code remains in two small private implementations. Using
WebdriverIO's common `browser.actions()` for web would switch the web path from
the selected BiDi endpoint to classic WebDriver solely to make the last call
look identical, so it is not used as an architectural shortcut.

No new gesture requires a transport adapter. A new transport is needed only
when a genuinely new input backend is introduced.

### Multi-touch boundary

`pinch` stays on the existing dedicated `multiTouch` capability and
`appium-touch` binding. It is not compiled by the mouse-keyboard-wheel composer,
and the new transport invariant does not require `multiTouch` to share a backend
with keyboard or wheel. This plan does not edit `touch.ts`, add mobile gesture
methods, or add mobile tests.

The public `Input` object may continue to expose `pinch` through its separate
capability-owned member, but `InputSequence`, its compiler, and its transport
contain no optional `pinch` method. A future mobile input project may adopt an
equivalent multi-source sequence model for fingers without changing the
physical names used by shared scenarios.

Existing physical helpers that already work through `appium-touch` continue to
use the unchanged `InputBinding` when that backend is selected. Web and macOS
route those same helpers through `InputSequenceTransport`. This is a composition
root distinction between active input modalities, not a deprecated API alias or
migration shim. No platform branch enters gesture construction or an editor
object.

### Native control activation

The Appium Mac2 `macos: click` element command is not a canvas input primitive.
It remains behind a separate control-activation boundary for ordinary native
controls. Canvas pointer gestures always use the synchronized physical sequence
transport. This prevents Mac2-specific element behavior from contaminating the
cross-platform gesture model.

### Editor delegation

`EditorNode`, canvas handles, and `CanvasViewport` resolve their accessibility
bounds and delegate to the shared physical gesture layer. They may choose a
default target point appropriate to their object, but they do not rebuild
pointer sequences or contain platform branches.

The global input infrastructure remains under `e2e/harness/core`. Canvas-only
convenience and coordinate resolution remain under `e2e/harness/editor`, so
future non-editor scenarios can reuse physical input without depending on the
canvas accessibility model.

## Errors, cleanup, and evidence

The compiler catches structurally invalid input before contacting a driver.
Transport errors retain the target, transport, sequence id, and failing phase
without rewriting the original driver error.

Every transport attempts release after `performActions`, including on failure.
If execution fails and release also fails, the execution error remains primary
and the cleanup error is attached as diagnostic evidence. If only release
fails, the release error fails the action.

Action traces record the compiled physical sequence, resolved viewport geometry,
motion duration, held keys/buttons, transport, and outcome. They describe what
was actually sent, not a semantic claim such as "node moved". Screenshots and
application state remain separate assertion/evidence layers.

## Verification

### Pure and contract tests

Unit coverage proves:

1. gesture helpers compile to the expected physical steps;
2. pointer, key, and wheel sources are synchronized into correct ticks;
3. modifiers remain down during pointer and wheel movement;
4. path timing is deterministic and distance-based within the central clamps;
5. invalid coordinates, state transitions, and unfinished sequences fail before
   driver execution;
6. web sends one multi-source BiDi request and always releases actions;
7. macOS sends one multi-source W3C request and always releases actions;
8. both transports preserve primary errors during failed cleanup;
9. editor node, handle, and canvas APIs delegate to shared gestures without
   platform branches;
10. the adapter registry remains total for current target capabilities and can
    accept a future transport without changing scenario types;
11. a compound sequence fails before execution if its required capabilities
    resolve to different adapter keys;
12. an adapter key absent from the sequence-transport registry cannot enter the
    composer path;
13. the existing multi-touch binding and pinch contract remain unchanged.

### Live web and macOS proof

Representative scenarios exercise both targets through real input:

- hover/move without clicking;
- Shift-click;
- Shift-drag from arbitrary canvas points;
- Alt-click or Alt-drag, according to the product interaction that exists;
- Space-drag and middle-button drag for viewport movement;
- modifier-wheel zoom;
- multi-segment drag;
- drag cancelled with Escape.

The existing skipped Shift selection, marquee selection, viewport zoom, and
drag-cancel scenarios are enabled when the corresponding product behavior and
oracle are present. A scenario is not marked passing merely because its input
request succeeded; it must assert the visible or accessible product result.

The manual/debug run retains a visible motion profile so pointer travel can be
observed in Chrome and the packaged macOS application. Automated verification
asserts the protocol trace and final product state rather than relying on visual
observation alone.

## Completion criteria

The design is complete when:

- authors use one physical input API on web and macOS;
- compound modifier gestures execute as one synchronized sequence;
- all canvas input patterns currently used by the product can be expressed
  without editor-internal calls;
- the representative live cases pass on both current targets;
- shared code has no platform branching outside transport and native-control
  activation boundaries;
- adding another gesture changes no transport;
- no iOS-specific implementation or test has been introduced;
- documentation and action-trace examples reflect the final day-zero API, with
  no compatibility aliases or migration code.
