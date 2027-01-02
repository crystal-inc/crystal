---
name: "@repo/perf architecture"
description: "Architecture and API docs for @repo/perf"
globs: "testing/perf/**"
applyTo: "testing/perf/**"
paths:
  - "testing/perf/**"
---

# @repo/perf

A headless performance harness for the Crystal editor. It drives real editor
gestures (the same interaction code paths a user's pointer and keyboard
trigger) against `@repo/product`, and reports **work counts**, not elapsed
time.

> The editor boots, its frames are steppable and counted, nineteen committed
> scenario scripts drive real input through it, and `runScenario` loads a
> scene, runs a script, and turns the result into `PerfResult[]`: one record
> per (phase, metric). Two classes of CI check ride on that: **scaling gates**
> (below), which compare one run against itself across scene sizes and need
> no stored number, and the **baseline comparison** (see "The CI layer"),
> which diffs a pull request against a recorded ancestor and writes the result
> into one sticky comment. `pnpm perf` (see "Running the CLI") is the local
> command that reproduces those same numbers, and its `--compare <ref>` diffs
> the current tree against a real checkout of another commit on one machine.

## Why counters, not timings

A work count (deltas serialized, tiles scheduled, chrome records emitted,
nodes touched) is a function of the scene and the script that drives it.
Running the same script against the same scene produces the same count every
time, on any machine. Elapsed milliseconds are not: a shared CI runner has
noisy neighbors, thermal throttling, and scheduling jitter that a wall-clock
number cannot distinguish from a real regression. Counting work instead of
timing it is what makes a performance assertion reproducible in CI rather than
merely plausible on one engineer's machine.

Timings still have a place (they're what a human ultimately cares about)
but they belong in a manual/profiling flow, not in this harness's pass/fail
gate.

## The boundary rule

This harness is a **host**, not a shortcut into the renderer's internals. It
may only supply implementations of the interfaces `@repo/product` and
`@repo/renderer` already accept as injected dependencies: `RenderCoreHost`,
`CanvasStateProvider`, `PresenceProvider`, and their siblings. Counting hooks
live inside those implementations (e.g. a `RenderCoreHost` that counts the
deltas and render requests it receives).

It must **never** construct product internals directly: no `new
DeltaSerializerV2()`, no `new ChromeProducer()`, no `new DirtyTracker()` in
this package. Reaching past the injection seam would let the harness observe
(or depend on) internal wiring the product is free to refactor, and would stop
measuring what a real host actually sees. If a count the harness needs isn't
observable through an existing injected interface, that's a gap in the
interface's contract to close at its owner, `@repo/renderer` or
`@repo/product`, not a reason to import the internal class here.

Two counts come from public reads rather than from an injected interface.
`RenderCoreCanvasEngine.readWorkTotals()` answers what the engine's own systems
did since it was created (geometry patches and passes, component instances
resolved from scratch). `src/boot/countBindingChecks.ts` wraps the document's
public `valueSourceIndex.getAllConsumers`: whoever checks every token binding
asks it for the whole list, so the list's length is that caller's work.

## Environment

`src/env/setupEnv.ts`, `src/env/jsdomSetup.ts` and `src/env/frameQueue.ts`
supply the deterministic DOM surface and drainable `requestAnimationFrame`
queue the boot depends on to start and to be steppable one frame at a time.
`installJsdomStubs` stubs
exactly three jsdom gaps the engine hits unguarded (`ResizeObserver`,
pointer-capture methods, and `getBoundingClientRect`) plus two properties
(`devicePixelRatio`, and the container's `clientWidth`/`clientHeight`, both
`0` under jsdom by default). `createFrameQueue` replaces
`requestAnimationFrame`/`cancelAnimationFrame` with a queue that swaps its
backing array out before running callbacks, so a callback that re-arms itself
lands in the next flush rather than looping forever within the current one.

**Known fidelity gap (label measurement):** `canvas.getContext('2d')` returns
`null` under jsdom (jsdom does not implement it without the optional native
`canvas` package), so the engine's chrome label measurer falls back to zero
width. The measurer is not injectable from outside the engine, so any counters
this harness produces that are sensitive to label geometry are not faithful:
read them accordingly. It is a recorded limitation, not something to shim from
this side.

**Known fidelity gap (cancellation):** `createFrameQueue`'s
`cancelAnimationFrame` is a no-op. A frame the driver cancels therefore stays
queued and still runs on the next flush. Nothing reaches it today
(`RenderCoreFrameDriver` cancels only in `destroy()`, after which no flush
follows) and the direction is safe: an uncancelled frame can only ADD work to
a count, never remove it. It could not, in particular, have produced the idle
zero recorded below. Worth closing before any scenario cancels a frame and
keeps measuring.

## Booting the editor

`src/boot/bootEditor.ts` starts the REAL editor: `WorkspaceDoc.createEphemeral`
(the production factory: unpooled, unpersisted, no IndexedDB) with a pinned
`clientId`, the product's own `createStateProvider` over it, the product's own
`presenceProvider`, the product's own plugin registration
(`createRenderCoreEngine`), and a `RenderCoreHost` that counts instead of
rasterizing. It returns the document, the canvas, the live counters, a
`flushFrames(n)` that runs exactly `n` animation frames, `pending()` (how many
callbacks are queued but not yet run: 0 means the loop went back to sleep),
`setViewport(viewport)` (moves the camera through the exact
`CanvasStateProvider` the engine was `init`-ed with: the same interface a real
wheel/pinch gesture calls, invoked directly instead of synthesizing wheel
deltas), `setTool(tool, subTool?)` (selects a tool through the same
`CanvasStateProvider.setActiveTool`/`setActiveSubTool` seam `useToolShortcuts`
writes through, one layer lower; that hook is a React effect `bootEditor`
never mounts), a counter reset, and a `destroy()`.

Everything the harness supplies there is an injected interface. It constructs
no engine internal: the delta serializer, chrome producer, presence bridge,
graph binding, dirty tracker and frame driver are all assembled by
`RenderCoreCanvasEngine.init`, which owns their order.

The composition comes from `@repo/product/editor-engine` rather than being
written again here. That subpath exists for this harness, and the reason is
drift: a second hand-written state provider or a hand-picked plugin subset
agrees with production until it quietly does not, and a number measured against
the divergence is a number about the harness.

Two publications a non-React caller has to make for the state provider to
resolve anything (`setCurrentDoc(doc)` and `attachSceneGraph(page.sceneGraph)`)
are process-global module state, so `destroy()` undoes both. It does not seed
the active-page store: `getActivePageId` resolves the mounted page through
`findScenePage`, which is the same path the product's own non-React test helper
relies on.

### What `destroy()` does not unwind, and what resets it

`destroy()` unwinds only what `bootEditor` itself published. The product's
editor is a module-scoped singleton in several more places, all of which
survive a boot/destroy cycle inside a single vitest worker. `bootEditor` opens
by calling `resetModuleGlobals()` (`src/env/resetGlobals.ts`) to put them back.

**This is the harness's central claim, so it is measured rather than argued.**
One script (boot, add a rect at a fixed world position, click its centre,
count the chrome) run twice in one process, _before_ any reset existed:

```
run 1   chromeBytes 270    camera at the default  0,     0    @ 1.25
run 2   chromeBytes   0    camera at run 1's     -2400, -2400 @ 1.25
```

Run 1 left the camera panned; run 2 booted into it, so the identical click
landed on empty canvas and selected nothing. Nothing about the product changed
between those two numbers. `__tests__/determinism.test.ts` is that scenario,
and it fails with exactly that diff if `resetModuleGlobals()` is removed.

What is reset, each through a seam owned by the module that owns the state
(`@repo/product/editor-engine`'s `__resetForMeasurement`):

1. **Nine Zustand stores**, each a module-level `create(...)`: `scene`,
   `selection`, `viewport`, `tools`, `theme`, `frameLock`, `activePage`,
   `editing`, `canvasPreferences`, exactly the
   nine `createStateProvider`'s `subscribe` fans out over, which makes them
   the complete set of product state the engine can observe. Restored via zustand's `getInitialState()`, so
   the reset cannot drift from any store's shape.
2. **`creationPropertyMemory`**: the session-sticky creation-property
   singleton. A boot that draws a 240 × 160 frame leaves the next boot's
   click-created frame at 240 × 160. Its own `resetAll()` also clears the
   `sessionStorage` behind it.
3. **`stateProvider`'s `cachedTheme` / `cachedThemeResult`**: a module-level
   memo whose key (`theme|pattern|color`) does _not_ cover the computed-style
   colors it stores, so it can serve a second run colors resolved against the
   first run's document. Those colors ride the chrome wire.

What is deliberately **not** reset, each measured and found not to move a
counter (resetting them would state a dependency the evidence does not support):

- **`generateId()`'s counter** (`@repo/shared`). Node ids genuinely differ
  between runs (`1,2,3` then `4,5,6`), but the delta interns ids to integers so
  the string never reaches the wire: seven runs spanning ids 1–18, plus one
  forced to 40-character ids, all produced `deltaBytes` 297.
- **`Math.random()` jitter** in `jittered-fractional-indexing`, reached through
  `@repo/engine`'s `FractionalIndex`. `sys:index` keys vary run to run in
  content _and length_ (`a0vHb3n`, `a1zxUPoqG`, `ZzCT0rz`) with `deltaBytes`
  unmoved: REORDER records carry interned ids, not index strings. Stubbing
  `Math.random` globally would be a large hammer for a quantity nothing
  measured depends on.
- **`setAssetByteResolver`** (`@repo/renderer`) and the scene store's stale
  `graph` pointer. Both are overwritten by the next boot before any frame is
  measured: `createRenderCoreEngine` re-installs the resolver,
  `attachSceneGraph` replaces the graph slot wholesale.

`src/env/setupEnv.ts` is a separate concern with the same flavour: a vitest
`setupFiles` entry, because zustand's `persist` resolves its storage once when
the store module is imported, so the `localStorage` this environment lacks has
to exist _before the product loads_ rather than before each boot.

`clientId` is pinned to `1`. An unpinned Yjs client id changes the varint width
baked into every scalar write, which moves delta byte counts with no product
change behind it.

**Measured, empty workspace, 1200 × 800 @ dpr 1:** the first frame pushes one
BULK delta of 12 bytes (the header alone: the page has no nodes), 36 bytes of
chrome, one `setViewport`, and one `render`. Then the loop sleeps: ten further
flushes run zero callbacks and issue zero renders. Adding one rect and flushing
again wakes exactly one frame carrying a 103-byte INCREMENTAL delta. That last
case is a test rather than a note because it is what separates ASLEEP from
DEAD: an engine that woke once and then lost its wake source satisfies both of
the other two.

## Scenario scripts

`src/script/types.ts` defines a `Script` (`{ id, scene, steps }`) as DATA: a
`Step` union of `pointer`, `key`, `camera`, `tool`, `resize-node`, `depart-remove`, `history`,
`idle`, and `settle`. `scene` names
a `SCENE_MANIFEST` id; it is inert to the interpreter itself, read by whatever
loads the scene before running the script (`runScenario`, below), not by
`runScript`.

Two optional fields shape what a script starts from:

- **`fixture`** adds content to the scene before anything is counted: `variant`,
  `flex-page`, or `token-bindings` (2,000 cards whose widths are bound to one
  Token).
- **`openPhase`** measures the opening itself. The editor boots from the scene's
  captured document, the way it meets a stored file, and everything from the
  boot until the loop sleeps is recorded under that phase. Without it the scene
  is loaded and settled first, and none of that is counted. The `open-file`
  script opens `selection-mixed-10000` this way.

`src/script/runScript.ts` interprets one `Script` against a `BootedEditor`,
returning one `StepOutcome` (`{ phase, executed, skipReason?, note? }`) per
step, in order:

- **`pointer`** dispatches a real `pointerdown` at `from`, `steps` interpolated
  `pointermove`s ending EXACTLY at `to` (the last move IS `to`, not a point
  approaching it), then `pointerup` at `to`, with `flushFrames(1)` after each, so a
  20-step drag drives 22 real frames, the same granularity a real pointer
  stream drives the engine at. `hover?: boolean` (default false) changes the
  shape entirely: `true` dispatches ONLY the interpolated `pointermove`s, no
  bracketing `pointerdown`/`pointerup`, because a real hover never fires
  either; a browser only emits `pointermove` while no button is held.
  `InteractionLayer.dispatch`'s `pointermove` branch already has a path for
  exactly that (no `activeHandler` claimed the stream, so every plugin's own
  hover-update runs instead of an active gesture continuing), so `hover: true`
  reaches an existing engine behavior rather than adding a new one. `buttons`
  is ignored when `hover` is true, and `from` itself is visited by a real
  `pointermove` (there is no `pointerdown` to carry it otherwise). Omitted,
  every existing script's click/drag/release shape is unchanged byte-for-byte.
- **`resize-node`** changes a layer's width through the scene graph. The
  `flex-edit` script adds a page of Fill sections whose rows grow with the
  scene (`addFlexPageFixture`) and resizes a layer in a two-card row, which
  reallocates nothing around it. The
  `variant-edit` script installs a variant with one child and four instances
  before measurement, then resizes the source child twice and settles each edit.
- **`depart-remove`** removes a subtree the way a parted remote delete does:
  it opens a departure on `rootId`, removes the subtree children first,
  `nodesPerPart` nodes and one frame per part, the root last, then ends the
  departure. The `depart-remove` script removes a section of the
  `flex-page` fixture, so its removal records grow with the scene while each
  part's should not grow past the nodes it removes.
- **`key`** dispatches `keydown` (`repeat` times, each `flushFrames(1)`
  between, `event.repeat` true after the first) then one `keyup`, on `window`,
  where `KeyboardEmitter` (`@repo/renderer`) listens, live under headless
  boot because `createRenderCoreEngine` starts it inside `engine.init`. Known
  gap: Cmd+D duplicate and arrow-key nudge are React hooks
  (Cmd+D lives in `useToolShortcuts`) that
  `bootEditor` never renders, so a `key` step cannot reach them; only
  renderer-level shortcuts (Delete, Escape, boolean ops, …) are reachable.
- **`camera`** calls `BootedEditor.setViewport({ x, y, scale })`, moving the
  camera to an EXACT target through the same `CanvasStateProvider.setViewport`
  a real wheel/pinch gesture calls, rather than synthesizing the wheel deltas
  that would be needed to land on a precise value, then `flushFrames(frames)`.
- **`tool`** selects `tool` (and optionally `subTool`) through
  `BootedEditor.setTool`: the same `CanvasStateProvider.setActiveTool`/
  `setActiveSubTool` seam `useToolShortcuts` (the real `r` → rectangle
  keybinding) writes through, one layer lower. That hook is a React effect
  mounted only by `Toolbar.tsx`, which `bootEditor` never renders, so a `key`
  step cannot reach it: `tool` reaches the same store one layer down instead
  of bypassing it, since every tool id the renderer/engine ever sees came from
  that same store either way. One `flushFrames(1)` lets anything the tool
  change wakes (hover reset, editing exit) run before the next step.
- **`history`** undoes or redoes through `runCanvasHistory`, the operation the
  editor's shortcut runs, and flushes frames until it is done. `undo-all` moves
  all 10,005 top-level elements, then undoes and redoes the move: each shows one
  preview of the whole move before it writes. `undo-with-tokens` moves one
  element in a file with 2,000 token bindings: the first undo (`cold`) checks
  every binding once, the next (`warm`) checks none.
- **`idle`** is `flushFrames(frames)` with no input: silence, on purpose. It is
  a first-class step because the silent tail after a gesture is where "the
  loop never went back to sleep" lives, and a script that stops at the last
  input event cannot see it.
- **`settle`** flushes one frame at a time until `pending()` reports zero (the
  loop quiesced on its own) or `maxFrames` is reached, then reports WHICH of
  the two ended it in `note`: a capped run and a quiesced run are different
  facts, and a caller measuring "time to quiescence" needs to know it never
  got there rather than read a capped run as a fast one.

A step whose `kind` this interpreter has no handler for (a future/foreign
target's step, or one reached only by bypassing the type system) is recorded
as an explicit `{ executed: false, skipReason }` rather than silently doing
nothing. Silent skipping is the dangerous failure mode: a target that quietly
skips work emits a SMALLER count, which reads as an improvement. `runScript`
does not throw for an unsupported kind, but it fails an explicit
`expectSelectionCount` contract. Put that expectation on a step when the
number of selected targets defines the workload on the script's declared
scene. The `drag-many` script requires 49 targets and `drag-all` requires 10,005
after their marquees and throughout both drags, so a run that silently drags
only one cannot become a misleadingly cheap baseline. Exploratory `--scene`
overrides do not inherit that count, since the same pointer path can select a
different number of targets on another scene.

### Script naming: consequence, not mechanism (`zoom` and `pan`)

A committed script's id should say what a human reads it as measuring, the
same rule `metrics/labels.ts`'s `METRIC_LABELS` states for metrics
(`src/script/scriptLabels.ts`'s `SCRIPT_LABELS` is the scenario-side half of
that same map, read alongside the id rather than replacing it; see that
module's own doc comment for the full reasoning and why the ids were kept
stable). `zoom.json` and `pan.json` are the two places this matters: both are
built ENTIRELY from `camera` steps (above), one exact
`CanvasStateProvider.setViewport` call per step, never a routed
wheel/pinch/scroll pointer event. A real wheel/pinch gesture drives many
clamped, per-event `setViewport` calls through
`NavigationHandler.handleWheel`; these two scripts land the camera at each
target in one call and let `flushFrames(frames)` run whatever that landing
WAKES. What they measure is therefore the settling cost of a camera already
at an exact position or scale (layout, chrome, LOD, culling reacting once),
not the cost of ROUTING a real gesture's stream of intermediate events. Their
ids still read as if they drove that stream; `SCRIPT_LABELS.zoom` and
`SCRIPT_LABELS.pan` say the consequence instead, and
`__tests__/script/scriptLabels.test.ts` checks that every committed script id
has a label and that these two specifically describe settling rather than
naming the gesture.

Renaming the ids outright was the other option and was rejected: `gates.json`
declares a scaling gate keyed on the `pan` script id, and this package's own
`scriptCatalog.test.ts` / `scaling.test.ts` key off both ids by name; a
rename would touch a committed gate declaration and multiple tests for a
naming-accuracy fix with no behavioral change behind it, exactly the kind of
collateral diff this rule (see `SCRIPT_LABELS`'s doc comment) exists to avoid.

## Counter collection: `runScenario`

`src/metrics/result.ts` defines the closed v1 metric set (`PERF_METRICS`, a
fixed array of 22 identifiers, each tagged with its unit, `'count'` or
`'bytes'`: nothing in this set is a duration; see "Why counters, not
timings" above) and the `PerfResult` record shape: one
`{ target, scene, script, phase, metric, label, value, unit, lowerIsBetter }`
per (phase, metric) pair. `src/metrics/labels.ts` maps every metric to a
plain-language `label`, typed `Record<PerfMetric, string>` so the map is
exhaustive over the closed set: a metric added to `PERF_METRICS` without a
matching label fails to compile. `metric` is the stable identifier a CI gate
keys off; `label` is what a human reads in a report, and the two are never
the same string.

`src/metrics/collect.ts`'s `runScenario({ scene, script })` boots the editor,
loads `scene`, then runs `script.steps` ONE AT A TIME (each through
`runScript(booted, { ...script, steps: [step] })`), snapshotting every
counter before and after each step and adding its delta into an accumulator
keyed by `step.phase`. Two steps that reuse the same phase label later in a
script land in one combined record; **phase attribution is the point**: a
result says which named phase got slower, not merely that the run did.

### The interaction-cost trap

`effectiveSceneGraph` / `resolveSceneTarget` / `hitTestGrab` are recorded by
`packages/renderer/src/interactions/interactionCost.ts`, gated by
`setInteractionCostRecording`. The engine calls that setter itself only from
`RenderCoreCanvasEngine.setFrameMetricsSink`, which additionally requires
`import.meta.env.DEV && sink !== null && core !== null`. Registering a
`FrameMetricsSink` looks like the supported way in, and is a DEAD END for
this harness specifically: `RenderCoreFrameDriver.emitMetrics` reads
`host.sampleFrameMetrics()` first and returns without ever calling the sink
when that comes back `null`, and `sampleFrameMetrics` requires
`core.readFrameMetrics`, a member `recordingHost.ts` deliberately does not
implement (no render-core pre-pass ever runs against this host, so a
synchronous frame-metrics snapshot never exists here). A sink registered here
would never fire, on any frame, and `setInteractionCostRecording` would
silently stay `false`.

So `collect.ts` calls `setInteractionCostRecording(true)` DIRECTLY and drains
`drainInteractionEventCosts()` itself after every step, bypassing the sink
pathway entirely. Both functions are internal to `@repo/renderer`: present
on the module but not on its root barrel (`INTERACTION_OPS` is, the setter
and drain are not) and, before this task, absent from its `package.json`
`exports` map. This package imports them from
`@repo/renderer/interactions/interactionCost`, a one-line subpath export
added to `packages/renderer/package.json` alongside this task, pointing at
the exact same module file the engine itself imports from: no new counting
site in product code, only a read path onto counting that already exists.
Recording is restored to whatever it was BEFORE `runScenario` ran, in a
`finally`, never unconditionally turned off: verified by
`collect.test.ts`'s two restore tests, one on the success path and one where
the scenario throws (an unknown scene id), because a restore contract proven
only on the happy path is not proven at all.

**All three count PER ROUTED INPUT EVENT, never per frame.** This is the
boundary to read them against, and it is a property of the counting site
rather than of this harness. `noteInteractionOp` writes into the innermost
open scope and drops the count when there is none, and the only
`beginInteractionOps()` in the repository is in `InteractionLayer.route`. So
the identical work done inside a `requestAnimationFrame` callback (which is
where `RenderCoreCanvasEngine.pushAndRender` → `serializeChrome` →
`ChromeProducer.build` runs) is counted by nobody. `METRIC_LABELS` says so
in the three labels themselves, because a pull-request comment shows nothing
else that would.

Measured rather than reasoned: `zoom` at `mixed-4506` pushes 7,509 chrome
bytes in its `cold` phase and issues 7 renders, so `ChromeProducer.build()`
demonstrably ran and it calls `effectiveSceneGraph(graph, ctx.localScene)`
unconditionally, and the metric reports `0`, in that phase and in every
other. `zoom` and `pan` are built entirely from `camera` steps, which route
no DOM event at all, so all three read `0` across both scripts.

Consequently a regression in per-frame chrome projection is invisible to all
three, and what they do cover is the gesture side: the projections, target
resolutions and grab hit-tests a real pointer or key stream causes inside its
own dispatch. Closing the gap is a `@repo/renderer` change (a second scope
around the frame, or a separate frame-side counter), not something reachable
from here: the same shape as the four UNAVAILABLE metrics below.

**`resolveSceneTarget` is a LOWER BOUND even within that scope.**
`noteInteractionOp('resolveSceneTarget')` is called from
`packages/renderer/src/interactions/helpers/countedResolveSceneTarget.ts`, a
counting wrapper around the engine's scene-target resolution. Renderer
interaction and selection imports are lint-guarded to use it, including the
marquee's virtual-target validation. Frame-only calls sit outside the routed
scope; direct engine calls in other packages remain invisible. The reported
count can therefore understate the real work, never overstate it.

### Three labels, one number

`framesRendered` and `hostRenderCalls` are always equal: `collect.ts` reads both
off the same `renderCalls` delta. `framesSignalled` equals them in every phase
of a full run except `undo-all`'s `undo` and `redo`, where the history operation
waits one frame of its own that draws nothing. Everywhere else every rAF tick
that runs issues exactly one `render()` and the loop never re-arms:
`recordingHost.render()` returns `0`, the value meaning "the tile schedule
drained", on every call, whereas a real host returns nonzero while tiles
remain and the frame driver schedules another. So `framesRendered` here means
"frames the TypeScript side initiated", never "frames the renderer needed",
the partial-render continuation path is never exercised, and a pull-request
comment renders one fact as three rows and counts it three times in its
"N measurements unchanged" tally.

### What is UNAVAILABLE here, and why, not a measured `0`

`dirtyNodes`, `dirtyTouches`, `programLiveVisible` and `programEffectBakes` are
part of the closed set (so a result always has a record to find) but none of the
four has a safe external read, for the two reasons below.

Reporting them as a measured `0` would be indistinguishable from "this run
genuinely marked nothing dirty and baked no effect": a comparator built
on these records would count them among its unchanged measurements forever,
implying coverage this harness does not have. So `PerfResult` is a
discriminated union: `MeasuredPerfResult` (`value: number`, `unavailable:
false`) or `UnavailablePerfResult` (`value: null`, `unavailable: true`,
`reason: string`). `collect.ts`'s `UNAVAILABLE_METRICS` map is the single
source for which of the metrics fall in the second bucket and why: the
result-building loop reads it, and `collect.test.ts`'s
`'marks exactly the undrainable metrics as unavailable…'` test asserts
the emitted set matches it exactly, so another metric going dark (or one of
these becoming readable) has to fail that test before it can pass
silently.

Both fields being REQUIRED (never omitted, never optional) rather than an
absent flag defaulting to "measured" is deliberate: a JSON/non-TS consumer
sees an explicit `"unavailable": true` sitting next to `"value": null` and
cannot mistake it for a real zero by skipping a check, and a TypeScript
consumer is forced to narrow on `unavailable` before `value` type-checks as
`number` at all.

The two reasons themselves:

- `dirtyNodes` / `dirtyTouches` come from `DirtyTracker.flush()`, entirely
  private inside `RenderCoreCanvasEngine` (no getter; the flushed
  `DirtyFlags` is a local variable consumed and discarded inside one method).
  The technically reachable `SceneGraph.getRecentNodeChanges()` is the same
  drain-once journal consumed by `DirtyTracker.poll()`. This package must not
  call it: an external drain would silently steal the engine's own dirty signal
  rather than safely measure it. Closing this gap is a `@repo/renderer` change
  (a running total beside the ones `readWorkTotals()` answers), not something
  reachable from outside the package.
- `programLiveVisible` / `programEffectBakes` are render-core's own frame
  counters, reached only through `RenderCoreHost.readFrameMetrics`, and no
  render-core runs behind the recording host. Closing this one needs a real
  render-core, not a renderer getter.

For the same reason nothing here counts drawing itself: what a blur or a shadow
costs, how a zoom fills its tiles, and how much graphics memory a file takes
need a graphics card.

`deltaRecords` has no such gap: `recordingHost.ts` reads it straight out of
the delta header's `count` u32 (byte offset 6, alongside the `flags` u16 at
offset 10 `bulkCalls` already reads), the same bytes `applyDeltas` already
receives. Verified against a real load: loading `mixed-1506` reports a bulk
delta of exactly `1506` records; adding one node afterward reports exactly
`1` incremental record.

### Live programs: what the harness can and cannot see

`live-programs.json` idles 120 frames over `programs-51`
(`buildProgramBenchScene` from `@repo/product/bench/programs`: 50 rects whose
fill reads `time`, one rect with a `time`-reading program effect, all inside the
1200 × 800 viewport). A scene builder receives the generation document's
`ProgramRegistry` beside its graph, and `loadScene` upserts the scene's
definitions into the booted document before any node.

The recording host implements `registerProgram` / `unregisterProgram` and counts
calls, the distinct wire ids they carry (the payload's leading u32) and
unregistrations; `hostProgramRegistrations` publishes the first.
`livePrograms.test.ts` pins that each definition is registered exactly once at
load, that 120 idle frames push none again, and (the limit) that the loop
SLEEPS through those frames: a visible live program keeps render-core busy by
returning nonzero from `render`, and the recording host's `render` returns 0,
so the live re-render path is never exercised here. Program usages inside the
scene delta (paint type 7, effect type 5) are not decoded; that would be a
second delta reader in this package. Repaint cost needs the in-editor
Performance tab.

So the scenario GUARDS definition-channel traffic (a definition pushed twice, or
pushed every frame, moves `hostProgramRegistrations` in `idle`) and NOT live
re-render cost. The builder's own test holds the scene to what it claims: every
fill node's only fill is the program paint and the effect node's only effect is
the program effect, so the scene cannot silently degrade to plain fills.

### The modifier channel: what a live gesture actually sends

A gesture in flight does not write the scene graph; it writes PRESENCE, and
`PresenceModifierBridge` translates each frame's snapshot into render-core's
modifier overlay. Resize/rotate/corner previews use the per-node
`setModifierBox` / `setModifierCorner` calls. A homogeneous translation uses
`setModifierGroup` once for membership and `updateModifierGroup` afterward for
only `{tx, ty}`. A sink without those optional group methods retains the exact
per-node `setModifier` fallback.

This is the dominant traffic across the host seam while a drag is held: the
delta channel stays almost silent, because nothing has been committed yet.
`hostModifierPushes` counts commands and `hostModifierIds` counts the node ids
carried by them; `deltaBytes` / `hostApplyCalls` are not proxies for either.
The recording host implements the group methods deliberately, so the harness
measures the same capability production web and native hosts expose instead of
silently forcing the compatibility fallback. Measured per phase:

| Script                    | modifier commands | modifier ids | `cleanModifiers` |
| ------------------------- | ----------------: | -----------: | ---------------: |
| `drag-all` @ mixed-15006  |                20 |       10,005 |                1 |
| `drag-many` @ mixed-4506  |                13 |           49 |                1 |
| `drag-one` @ mixed-1506   |                20 |           20 |                1 |
| `resize` @ mixed-1506     |           18 / 17 |      18 / 17 |                1 |
| `rotate` @ mixed-1506     |                20 |           20 |                1 |
| `undo-all`: undo, redo    |                 1 |       10,005 |                2 |
| scripts that move nothing |                 0 |            0 |                0 |

The `drag-many` compatibility path used to send `637` commands and `637` ids
per phase for the same 49-element selection. The group path sends membership
once and scalar updates thereafter: `13` commands and `49` ids. Keeping both
counters is what distinguishes fewer calls from merely packing the same O(N)
membership into every call.

`drag-all` is the whole-scene control: the camera fits the mixed-10k fixture
into the viewport, a real reverse marquee selects its 10,005 top-level roots
(asserted after selection, both drags and both settles), and the pointer moves
that selection for 20 updates. Its group path sends 20
commands and 10,005 ids once; the per-node compatibility path would send
200,100 commands and ids. The final drop remains visible separately as 10,005
delta records, so CI does not confuse fast preview transport with commit cost.

`setModifierCorner` is zero everywhere because no committed script drags a
corner-radius handle: a scenario gap of the same kind as `hostBulkCount`'s,
not a dead counting site. It is summed into `hostModifierPushes` rather than
given a permanently-zero metric of its own.

**`cleanModifiers` gets no metric, and that is a measurement, not an
oversight.** It reads exactly `1` per gesture, at every committed scene size
and every selection size, because the bridge cleans once on gesture end and
takes its clean+reapply branch only on an unknown baseline, a shrinking id set,
or a back-to-back gesture switch. A number pinned to the gesture count measures
how many gestures a script performs, which the script already says. Its failure
mode is covered anyway: forcing the clean+reapply branch every frame moves
the legacy per-node `drag-many` path's cleans `1 → 22` AND its pushes
`637 → 980`, because a clean
obliges the bridge to re-dispatch every current override. The push count sees
that regression on its own. It stays on `HostCounts` as `modifierCleans`,
unpublished, beside `viewportPushes`.

**Not a lower bound.** Unlike `resolveSceneTarget`, this counter is exact for
everything the renderer sends: `PresenceModifierBridge` is the only production
caller of the modifier members in `@repo/renderer`, and its `ModifierSink`
IS the injected `RenderCoreHost`, so no modifier traffic reaches render-core
without passing through the methods counted here. What it does NOT cover is
preview work that never uses the modifier overlay at all: a `LocalScene` ghost
is mirrored through the ordinary delta path and lands in `deltaBytes`.

## Scaling gates

`src/gates/scaling.ts` is one class of CI gate, and the one that needs no
stored baseline: it compares the SAME metric across scene sizes within a
single run and asserts the ratio it measures lands inside the band its
declared complexity class predicts. No committed "last known good" number, no
bootstrap run, no CI machinery beyond running the harness itself, so it
works on the very first pull request that touches this package, and on any
PR where a baseline artifact is missing or stale. It also sidesteps the
failure mode that makes curve-fitting approaches unreliable elsewhere
(Google Benchmark's `BigO` complexity fit has a long-standing open issue
about false complexity assertions from fitting noisy wall-clock timings):
this harness's counters are deterministic (see "Why counters, not timings"
above), so the ratio between two runs is exact, not a regression estimate.

```ts
export type ComplexityClass =
  'O(1)' | 'O(log n)' | 'O(n)' | 'O(n log n)' | 'O(n^2)';

export interface ScalingGate {
  metric: string; // a PerfMetric id, never one of the four UNAVAILABLE_METRICS
  script: string; // resolves to scripts/<script>.json
  scenes: string[]; // >= 2 SCENE_MANIFEST ids, smallest first
  expected: ComplexityClass;
  tolerance: number; // multiplicative band half-width; must be > 1
}
```

`allowedBand(expected, sizeRatio, tolerance)` is the pure arithmetic: the
growth factor `GROWTH[expected](sizeRatio)` a metric is expected to move by
for a scene `sizeRatio` times bigger, widened into `[centre / tolerance,
centre * tolerance]`. `evaluateScalingSeries(gate, points)` is the pure
verdict function: given a gate and its already-measured `ScalingPoint[]`
(one per declared scene, in order), it checks every ADJACENT pair's ratio
against `allowedBand`, so a regression between the second and third scene is
visible even when the first-to-second ratio still passes. It also validates
the gate's shape (a real, measured `PerfMetric`; a known `ComplexityClass`;
`tolerance > 1`; at least two known scenes) BEFORE looking at any point, so a
malformed declaration fails immediately rather than reporting a false
"measured" verdict. `runScalingGate(gate)` is the impure half: it loads
`scripts/<gate.script>.json` from disk, runs `runScenario` against each
declared scene IN ORDER (sequentially: see "What `destroy()` does not
unwind", above, for why concurrent boots are not safe here), sums
`gate.metric` across every phase each run reports, and hands the series to
`evaluateScalingSeries`. `loadScalingGates(path?)` parses and validates
`gates.json` (the default) or an explicit path into `ScalingGate[]`, checking
every field (including that the named script file and scene ids actually
exist) at LOAD time, before any scenario runs.

A gate can never be declared on a metric `collect.ts`'s `UNAVAILABLE_METRICS`
always reports as `unavailable: true`. Both `evaluateScalingSeries` and
`runScalingGate` check this (reading the SAME map `collect.ts` exports, not a
second copy of the names) and throw
rather than silently treating a `null` value as a measured `0`.

**The committed `gates.json`** declares seven gates, each measured
against `mixed-1506` and `mixed-4506` (a ~2.99x node-count separation:
`4506 / 1506`, computed from `SCENE_MANIFEST`, not a round "3x"):

| Metric                | Script          | Expected | Measured ratio     |
| --------------------- | --------------- | -------- | ------------------ |
| `effectiveSceneGraph` | `marquee`       | `O(1)`   | `12 / 12` = 1.000  |
| `resolveSceneTarget`  | `resize`        | `O(1)`   | `5 / 5` = 1.000    |
| `framesSignalled`     | `pan`           | `O(1)`   | `12 / 12` = 1.000  |
| `deltaRecords`        | `variant-edit`  | `O(1)`   | `10 / 10` = 1.000  |
| `framesSignalled`     | `variant-edit`  | `O(1)`   | `2 / 2` = 1.000    |
| `deltaRecords`        | `flex-edit`     | `O(1)`   | `10 / 10` = 1.000  |
| `deltaRecords`        | `depart-remove` | `O(n)`   | `191 / 71` = 2.690 |

`depart-remove` is `O(n)` because the removed section itself grows with the
scene; what the gate refuses is per-part cost growing too. That a removed part
sends nothing but its own nodes is pinned by the renderer's
`departureReflow.test.ts`: solving the layouts around each part again measures
`345 / 125` (`2.76`), inside the band.

Each gate uses a tolerance of 1.3. Resize replaces hover for the resolver gate because the
parent-entry fast path now correctly handles every hit in the hover script
without calling that resolver. `mixed-15006` is deliberately excluded from the
committed gates: even after batched scene loading, adding it to every scaling
gate would materially lengthen each `pnpm --filter @repo/perf test` run.
`marquee.json` and `hover.json` both carry their OWN baked `scene` field
pointing at a specific size (`mixed-15006` and `mixed-4506` respectively);
`runScenario`'s `scene` and `script` are independent parameters, and a
script's own `.scene` field is inert to execution (see "Scenario scripts",
above), so pointing the SAME committed script at a smaller scene is
mechanically valid: `buildMixed` / `buildBenchScene` share one `place(i)`
grid and one seeded LCG sequence, so the region each script's absolute
pointer/camera coordinates sweep is byte-identical across scene sizes; only
how much MORE scene exists off-screen differs.

### The marquee/resolveSceneTarget confound (corrected finding)

An earlier version of this section reported `resolveSceneTarget` during the
`marquee` script as a product defect (its count grows almost exactly in
proportion to scene size (`2010 → 6010`, mixed-1506 → mixed-4506, a ratio of
2.990 against a size ratio of 2.992)) and wired that as an asserted-failing
test. **That was wrong and has been refuted by tracing the actual source**,
not merely re-measured:

- `place(i)`'s grid (`buildBenchScene.ts`) has a FIXED width, `GRID = 40`
  columns × 140 = 5600 world units, and a HEIGHT that GROWS with node
  count: mixed-1506 is ~3660 tall, mixed-4506 is ~10660 tall, mixed-15006 is
  ~35160 tall.
- `marquee.json`'s camera (`x:30, y:30, scale:0.04`) and pointer sweep
  (screen `(5,5) → (250,720)`) are ABSOLUTE (nothing in the script derives
  from scene size) and resolve to a FIXED world rectangle,
  `screenToWorld`'d as `x ∈ [-625, 5500]`, `y ∈ [-625, 17250]`.
- **Both mixed-1506 and mixed-4506 fit ENTIRELY inside that swept
  rectangle.** At both sizes this marquee selects essentially the WHOLE
  scene (twice: cold and warm). Only `mixed-15006` (~35160 tall) exceeds
  the sweep, and only there does the marquee actually select roughly HALF
  the scene; reading `marquee.json` as "a drag on empty canvas across half
  the scene" is accurate ONLY at that largest size, not at mixed-1506 or
  mixed-4506.
- At the time of that measurement, the selected-target projection resolved
  every selected node. Selecting ~100% of the scene at both measured sizes
  therefore made the count track selection size, not unrelated off-screen
  nodes. The current projection reads ordinary selected nodes directly and
  reserves the full resolver for instances. The old count explains the
  former measurement; it is not a current cost claim.
- The hypothesized defect (marquee not using the spatial index) is directly
  contradicted: `MarqueeInteraction` DOES call
  `spatialIndex.search(marqueeBounds)` for candidate selection
  (`packages/renderer/src/interactions/gestures/MarqueeInteraction.ts`).
- The former `hover`/`resolveSceneTarget` gate (flat, `90 / 90` before the
  parent-entry fast path made it zero) was never a fair contrast either: a
  point hit test structurally resolves at most ONE
  target regardless of scene size, so it could never have shown this
  confound even if marquee's selected-fraction problem were fixed.

**What a valid test of the original hypothesis would need** (recorded here,
not built this round: new scope): a marquee script whose SELECTED COUNT
stays roughly CONSTANT across scene sizes, rather than one that selects
virtually everything at every size tested. Concretely: a small, fixed-world
footprint (say, one that always covers a handful of grid cells near the
origin, well inside `place(i)`'s densest region at every committed scene
size) so growth in `resolveSceneTarget` would then isolate "does the cost
per selected node grow with UNRELATED off-screen scene size" from "did we
just select more nodes": the two are conflated by the current
`marquee.json` at the two sizes cheap enough to run routinely. No
`gates.json` entry is declared for this until that script exists and is
independently verified to hold its selected count flat.

## The CI layer

The other class of check: diff a pull request's run against a recorded
ancestor and say so in one comment. Everything deciding WHAT changed is pure
and lives in `src/ci/`; the CLIs under `cli/` are argv, filesystem and
`gh`; the workflows are the schedule.

```
src/version.ts          # PERF_HARNESS_VERSION, and nothing else (see "A leaf, on purpose")
src/ci/baselineStore.ts # the BaselineRecord format + the nearest-ancestor lookup
src/ci/compare.ts       # the policy over diffResults: moved / unchanged / not-measured
src/ci/comment.ts       # the rendered comment, its marker, and the embedded head run
src/ci/rediff.ts        # note on every open pull request that `main` moved
src/ci/timingComment.ts # the comment of the paired timing run
src/ci/untrustedResults.ts # reads what a fork's run uploaded: known names and numbers only
src/ci/forkReport.ts    # a fork's finished run -> its pull request and comments
src/cli/*Args.ts        # one pure argv parser per CLI

cli/recordBaseline.ts   # run everything at one sha, write baselines/<sha>.json
cli/compare.ts          # diff a head run against the nearest baseline, write comment.md
cli/rediffOpenPrs.ts    # the gh-backed driver for src/ci/rediff.ts
cli/renderTiming.ts     # render the paired timing comment, write markdown
cli/reportForkRun.ts    # the gh/git-backed driver for src/ci/forkReport.ts
cli/postComment.sh      # post or update one rendered comment
```

### Where a baseline lives

A baseline is one commit's complete run, every `PerfResult` `runAll`
produced, stored as `baselines/<sha>.json` on a dedicated **`perf-baselines`
orphan branch**, never on a source branch. The orphan branch rather than
`actions/cache` because cache entries evict on 7 days or LRU, while a
baseline has to stay addressable by SHA indefinitely: a pull request off a
long-lived branch looks for the nearest ANCESTOR that has one.
`findNearestBaseline` walks a nearest-first candidate list and reports the
`distance` it had to travel, which the comment then names: a fallback past
the merge base means intervening commits could have moved counters this pull
request would otherwise be blamed for.

`serializeBaseline` writes through `@repo/shared`'s `canonicalJsonStringify`,
so re-recording an identical result set produces a byte-identical file and a
no-op re-run never dirties the branch. `parseBaseline` refuses a record whose
`harnessVersion` is not the running `PERF_HARNESS_VERSION`: the branch keeps
every file forever, so an ancestor walk can legitimately land on one written
several schema versions ago, and diffing across that silently is the failure
the field exists to prevent. A refused record is reported exactly like a
missing one. There is no usable basis either way.

Version 2 exists because schema 6 (document programs) changed every committed
scene's bytes (re-blessed in `sceneManifest.ts`) and three metrics joined the set
(`hostProgramRegistrations`, `programLiveVisible`, `programEffectBakes`): a
version-1 baseline reads as "no usable baseline" rather than attributing those
moves to the pull request under review.

Version 3 exists because a scene load now drains staged landings and a
streaming page before counters reset, which moves counters against an older
baseline.

### What the comment says

`compare(base, head)` is policy over `src/cli/diffResults.ts`, which already
owns matching by `(target, scene, script, phase, metric)` and the
unavailable-on-either-side rules. It sorts each row into one of three
outcomes, and the third is the one worth stating: a row **unavailable on both
sides** carries no information at all, so it is counted in `notMeasured` and
never listed. Four metrics per phase are always unavailable and a full run
has 69 phases, so without that rule every comment would carry 276 rows
reading `unavailable | unavailable | unavailable`. Unavailable on exactly ONE
side stays listed: a metric becoming or ceasing to be measurable is real news.

There is **no threshold band**. These are deterministic work counts, not
timings, so there is no noise for a threshold to absorb and any increase is a
regression. The comment is organised around that: groups whose any phase went
up lead, under "**N actions got more expensive**", and everything else
(groups that only improved, the unchanged tally, the not-measured tally)
collapses into one `<details>`. A group is one (target, scene, script,
metric) with its phases stacked in one cell, so a reader sees a whole action
at once rather than one row per phase. Actions are named through
`SCRIPT_LABELS` and metrics through `METRIC_LABELS`, never by identifier.

### The embedded head run

Every comment carries the head run's complete `PerfResult[]`, gzipped and
base64'd, in a trailing `<!-- perf-bot-results:… -->` line, so the numbers
behind a comment can be read back without running the benchmark again.

When `main` moves, the comment keeps its numbers: they compare against the
pull request's merge base, and a new `main` tip would mix in whatever else
merged since. `rediff.ts` only adds (or replaces) a one-line note naming the
new `main`; the next push measures again.

The encoding is not decoration. A real 560-record run is 166,532 bytes raw
against GitHub's 65,536-character comment limit: the design fails at runtime
on the first pull request that reaches it. Measured on that same run: compact
tuples 28,912; gzip+base64 of the full records **5,948**. The full records
won over a compact projection because reading them back needs no
reconstruction of `label` / `unit` / `unavailable` / `reason`, which would be
a second place stating what `labels.ts` already owns. `renderComment` still
checks the assembled body against the limit and drops the whole block, in
words, rather than truncating it: a truncated block would deserialize into
wrong numbers, which is worse than none.

`decodeResults` therefore treats that block as untrusted: it may have been
written weeks earlier by a past version of this renderer, so a version
mismatch or a structurally wrong record returns `null`, indistinguishable
from a comment with no embed.

### Sticky by marker, in both directions

Every workflow identifies the comment the same way: search the pull request's
comments by `github-actions[bot]` for the marker and PATCH that id, else POST a
new one (`cli/postComment.sh`). Not
`gh pr comment --edit-last`, which means "the last comment by the current
user" and under `GITHUB_TOKEN` that user is `github-actions[bot]`, shared
with every other workflow that ever comments. Not a sticky-comment action
either, because the post-merge job iterates every open pull request and an
action only addresses the current one: two mechanisms with two notions of
identity produce two comments on one pull request.

The opt-in A/B timing job writes a SEPARATE comment under
`<!-- perf-timing-bot -->`: rendering it through `renderComment` would stamp
the counters comment's own marker, and whichever job ran second would
overwrite the other. Neither marker is a substring of the other.

### Pull requests from forks

GitHub gives a `pull_request` run from a fork a read-only token, so `perf-pr.yml`
only measures there and uploads the results. When it has finished,
`perf-report.yml` runs from the default branch, renders the same comments with
`main`'s code and posts them. Four rules keep a stranger's code away from a token
that can write:

- **It runs nothing of the pull request.** It never checks out, installs or
  builds its code. The job that reads the results can only read; a second job,
  which gets nothing but the rendered markdown, posts it.
- **The results are data.** `readUntrustedResults` accepts only metrics, scripts,
  phases and scenes this checkout knows, and whole numbers in a sane range. It
  builds every record again from its own names and labels, so no text of the
  file reaches the comment. The archive is never unpacked: each file is read out
  by a fixed name and up to a size.
- **The pull request comes from GitHub.** The run's fork, branch and commit must
  match one open pull request whose head is still that commit; a stale run posts
  nothing. The head is checked again right before posting.
- **The measured base is checked.** A run measures the merge with the base
  branch, and GitHub's record of the run does not name that base commit, so
  `perf-pr.yml` writes it beside the results. It only counts when it is one of
  the base branch's own recent commits.

Results that break a rule get a fixed sentence instead of numbers, which replaces
the older comment. A pull request from a fork that adds a metric, a script or a
scene gets that sentence too, until `main` knows the new name. A comment that
cannot be rendered or posted fails the `perf report` run.

What the rules cannot promise is that the numbers are honest: the fork's code
measured itself. Read a doubtful change, then measure it with `pnpm perf --compare main`.

### The workflows

| Workflow                              | Trigger                        | What it does                                                                                                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/perf-pr.yml`       | `pull_request`                 | `bench`: probe the baseline branch, resolve the nearest ancestor baseline, measure HEAD, render, post/update the sticky comment (not for a fork). `timing`: opt-in behind the `perf-timing` label, a paired base-vs-head `--repeat 200` run on ONE runner, reported and never compared. |
| `.github/workflows/perf-report.yml`   | `workflow_run`, after `perf`   | For a pull request from a fork: validate the uploaded results, render with `main`'s code, post/update both comments.                                                                                                                                                                    |
| `.github/workflows/perf-baseline.yml` | push to `main`                 | Record `baselines/<sha>.json`, publish it to the `perf-baselines` orphan branch, then note on every open pull request that `main` moved.                                                                                                                                                |
| `.github/workflows/test.yml`          | `pull_request`, push to `main` | This package's own `test` / `check-types` / `lint`.                                                                                                                                                                                                                                     |

`perf-pr.yml` and `test.yml` scope themselves with a step-level path check rather than
`on: paths`, which would leave a required check permanently pending on an
out-of-scope pull request. The check **fails open**: only a range that
resolved AND diffed can narrow it to a skip, so a `git diff` that errors runs
the job and says why. The path regex includes `packages/client/product`,
because `bootEditor` boots the product's own engine composition and a change
there moves these counters directly.

Two shell rules the workflows are written to, both learned by running them:
never let a pipe's CONSUMER bound a walk (`git rev-list | head -n 500` kills
git with SIGPIPE, which `pipefail` turns into a failed step:
`--max-count=500` bounds it at the producer instead), and never inline a
command substitution into an `echo` argument, where a failure keeps echo's
exit 0 and the empty result reads as a normal outcome.

The baseline fetch is authenticated: `crystal` is private, so an anonymous
fetch fails on every run, and `|| echo "no baseline branch yet"` would
collapse that into the same signal as a repository that has simply never
recorded one. A 404 from the refs API means "not recorded yet" and is silent;
anything else is a `::error::`, and rides into the comment as a loud banner
above the ordinary text.

### A leaf, on purpose

`src/ci/*` must import **no product module**. `cli/compare.ts` is a plain
node process that reads two JSON files and renders markdown; it installs no
jsdom. Importing `PERF_HARNESS_VERSION` from `src/index.ts` would pull in
`collect.ts` → `bootEditor` → `@repo/product`, which touches `document` at
module scope, so the constant lives in its own importless
`src/version.ts`.

The durable part is not the extraction but
`__tests__/ci/nodeBoundary.test.ts`, which imports all three `src/ci` modules
under `// @vitest-environment node`. This package's default is `jsdom`, which
masks the breakage completely: without that one test the defect returns the
first time somebody adds a convenient barrel import, and it returns as a CI
crash after the expensive measurement step has already run, with a green test
suite behind it.

## Negative control: what was proven to actually move

A metric that never moves is worse than no metric: it sits in a results table
counted among "unchanged" and tells nobody anything true.
`__tests__/negativeControl.test.ts` is the committed, fast half of a full
manual sweep that planted a real, plausible regression directly in
`@repo/renderer` production code for every one of the original twelve MEASURED metrics
(one at a time, run, measured, reverted, confirmed clean via `git diff`)
and recorded whether the metric moved. All twelve did, under at least one
mutation. The thirteenth measured metric, `hostModifierIds`, is pinned by the
recording-host group test and the real `drag-many` scenario described above.
`hostModifierPushes`'s original negative control was the bridge's
documented per-frame diff on the legacy per-node sink: dispatching every
resolved call regardless of `sameCall` moved `drag-many` at `mixed-4506` from
`637` to `980` per phase. The recording host now exercises the production group
capability; its direct host test pins both group-command and membership-id
counting, while the real scenario pins the resulting `13` commands / `49` ids.
Three further
findings from that sweep are worth keeping here:

- **`hostBulkCount` is `0` in every phase but `open-file`'s `open`, and that is
  what the scripts do, not a dead counter.** `runScenario` settles and resets counters immediately after the
  scene's own bulk load (`collect.ts`'s `SETTLE_FRAMES_AFTER_LOAD` +
  `resetCounters()`), and no committed script does anything mid-run (a page
  switch, a mirror-recovery re-BULK) that would trigger a SECOND bulk push.
  The counting site itself is alive: forcing `RenderCoreGraphBinding.pushDelta`
  to always take the bulk branch moved `resize.json`'s total `hostBulkCount`
  from `0` to `22` in one run, and `negativeControl.test.ts` separately proves
  the scene's own first load sets it to exactly `1` before the settle/reset
  zeroes it for phase attribution. No `gates.json` entry exists on this metric:
  correctly, since an `O(1)` gate on a permanent `0` would pass trivially
  and prove nothing (see `evaluateScalingSeries`'s own "zero-to-zero passes
  trivially" case in `scaling.test.ts`).
- **The committed `effectiveSceneGraph`/`marquee` gate does not cover the
  container-label cache.** Defeating `ContainerLabelPreparation`'s cache-hit
  check moved `effectiveSceneGraph` cleanly on `resize.json` (+1 to +22 per
  phase, depending on phase length) but produced ZERO movement on
  `marquee.json` at any committed size: `marquee.json`'s camera sets
  `scale: 0.04`, at which container labels are hidden by LOD, so
  `ChromeProducer.build()` never calls `ContainerLabelPreparation.read()` at
  all during that script. But `build()`'s own unconditional
  `effectiveSceneGraph` call is not what the gate covers either, and cannot
  be: it happens on a frame, outside any routed event, where nothing counts
  it (see "The interaction-cost trap"). What the gate measures is the
  gesture side: 12 projections built while routing `marquee.json`'s 82
  pointer events, `5` in `cold` plus `7` in `warm`, identical at
  `mixed-1506` and `mixed-4506`. That is a real and genuinely flat claim
  about the marquee gesture; it is not a claim about chrome production per
  frame, and no committed gate is.
- **`resolveSceneTarget`'s lower-bound property (see above) was confirmed by
  measurement, not merely documented.** Bypassing the counted wrapper at
  the then-existing selected-target resolver
  (`selection/projectSceneSelection.ts`), calling
  `@repo/engine/scene`'s `resolveSceneTarget` directly instead of
  `countedResolveSceneTarget`, dropped `resize.json`'s totals by exactly `1`
  per phase while every other metric (bytes, render calls, `hitTestGrab`, …)
  stayed identical: the real selection-chrome work still happened, only the
  count of it silently disappeared. Separately, the memoization inside
  `hitTestGrab`'s `boxById` cache could not be shown to move
  `resolveSceneTarget` at all on any committed `mixed-*` scene, because none
  of them contain a component-instance node: the one case that cache
  actually protects. Neither result changes anything in this package; both
  are recorded because they bound what this metric can be trusted to mean.

## Running the test suite

```bash
pnpm --filter @repo/perf test
```

or, from inside this package:

```bash
pnpm test
pnpm check-types
pnpm lint
```

Tests run under `vitest` with a `jsdom` environment, matching the DOM surface
the harness's headless host needs to satisfy the product's browser
assumptions without a real browser. One file opts out with
`// @vitest-environment node`, and has to; see "A leaf, on purpose".

## Running the CLI

```bash
pnpm perf [options]
```

Root `package.json` wires `perf` to `pnpm --filter @repo/perf perf`, which runs
`testing/perf/cli/main.ts` (Node with the TypeScript loader and `cli/rawSvgLoader.mjs`, which answers Vite's `?raw`, `?url` and stylesheet imports): a thin argv/console wrapper
over the same `runAll` / `runScenario` the test suite calls in-process (see
`cli/main.ts`'s own doc comment for why the product modules it eventually
reaches are imported dynamically, after installing the same jsdom environment
vitest installs). `__tests__/cli/main.test.ts` checks this directly: it runs
the CLI as a real subprocess AND `runAll` in-process for the identical
(script, scene) pair and asserts the two `results` arrays are equal: the
same numbers, reached through two different processes. This is the
mechanism the "reproduces locally" claim above rests on.

```
Usage: pnpm perf [options]

Options:
  --script <id>    Run only this script. Repeatable. Default: every
                   committed script (testing/perf/scripts/*.json).
  --scene <id>     Run the selected script(s) against this scene instead of
                   each script's own declared scene. Repeatable: with
                   multiple values, every selected script runs against
                   every given scene. This is the deliberately OPT-IN
                   expensive path: large scenes add seconds per script even
                   with batched scene loading.
  --repeat <n>     Run each (script, scene) pair n times and report
                   wall-clock timing (totalMs/meanMs) alongside the
                   counters. Timing is a human signal only: never gated,
                   never diffed by --compare. Omitted: counters only.
  --compare <ref>  Run the CURRENT tree and a real, isolated
                   `git worktree` checkout of <ref>, then print a
                   before/after diff of the counters (never the timing).
                   Meaningful only on one constant machine: see
                   "Why counters, not timings" above.
  --json <path>    Write JSON to this file instead of stdout.
  -h, --help       Show this help.
```

`--json <path>` writes the JSON there and leaves stdout empty; every other
message (progress, the write confirmation, errors) goes to stderr, so
`pnpm perf | jq .` never has to filter progress noise out of stdout. A plain
run's output is `{ target: 'node-headless', harnessVersion, results:
PerfResult[], timing?: TimingResult[] }`; `timing` is present only when
`--repeat` was given. `--compare <ref>` instead prints `{ target,
harnessVersion, compare: { ref, baseCommit, headCommit }, before, after,
diff, note }`, where `before`/`after` are each a plain-run output for the
other ref / the current tree, and `diff` is `ComparisonRow[]` matched by
`(script, scene, phase, metric)`; see `src/cli/diffResults.ts`. `--repeat`'s
timing is run and reported unmodified on BOTH sides of a `--compare` when
given, but `diffResults` never reads it: a wall-clock number stays a human
signal even inside a diff, for the same reason it is never gated (see "Why
counters, not timings" above).

**What a default run costs (measured, not estimated):** the latest verified
local run executed all 11 scripts, including `drag-all` against
`mixed-15006`, and produced 731 `PerfResult` records in roughly two minutes.
Four scripts now use `mixed-15006`: `drag-all`, `draw-rect`, `idle`, and
`marquee`. That is the cost the per-script scene defaults were chosen to bound (see
"Scaling gates" above for why `mixed-15006` itself is excluded from the
committed gates): no special-casing was needed in the CLI to keep the
default run sane. `--scene` is the deliberately opt-in expensive path: it
crosses every selected script with every given scene rather than each
script's own default.

`--compare <ref>` is heavier, and deliberately so rather than hidden: a
self-comparison (`--compare HEAD --script hover --scene mixed-1506`) took
**~51 seconds total** (worktree creation, `pnpm install --frozen-lockfile
--filter @repo/perf...` against an already-warm pnpm content store, a full
subprocess CLI run at the other ref, the diff itself, and worktree cleanup)
and reported `0` nonzero deltas across all 48 rows, confirming the pipeline
is honest (identical trees produce an identical diff) as well as functional.
Comparing more scripts/scenes scales the same way the plain run does, on top
of that fixed worktree/install overhead.

```bash
pnpm perf
pnpm perf --script marquee --scene mixed-1506
pnpm perf --repeat 5 --json out.json
pnpm perf --compare main
```

### The CI CLIs

What the workflows drive. Each has its own `--help`, and
`__tests__/cli/usageDrift.test.ts` holds every declared `parseArgs` option to
appearing in its `USAGE` text, so a flag cannot exist undocumented. They are
runnable by hand, which is how the shell around them was verified.

```bash
# Record one commit's baseline; prints the written path on stdout, nothing else.
pnpm --filter @repo/perf exec tsx cli/recordBaseline.ts --sha "$SHA"

# Diff a head run against the nearest recorded ancestor; writes the markdown.
# Exits 0 once the arguments are valid: a missing, distant, or unusable
# baseline is reported IN the output, never as a process failure.
pnpm --filter @repo/perf exec tsx cli/compare.ts \
  --head head.json --out comment.md \
  --baselines-dir <perf-baselines checkout> --candidates <sha,sha,…>

# Note on every open pull request that main moved to <sha>.
# Needs GH_TOKEN and GITHUB_REPOSITORY. Writes to live pull requests.
pnpm --filter @repo/perf exec tsx cli/rediffOpenPrs.ts --sha "$SHA"

# Render the comments for a fork's finished run. Only reads from GitHub.
# Needs GITHUB_REPOSITORY and origin/perf-baselines.
pnpm --filter @repo/perf exec tsx cli/reportForkRun.ts --run <id> --out <dir>
```

`rediffOpenPrs` is the one with a failure policy worth knowing: a pull
request with no sticky comment is a SKIP and carries no
signal. A per-pull-request error is a `::warning::` and the loop continues.
The process exits nonzero only when the listing itself failed, or when every
pull request it ATTEMPTED failed: a broken token rather than a flaky call,
except at one open pull request, where the two are the same event.
