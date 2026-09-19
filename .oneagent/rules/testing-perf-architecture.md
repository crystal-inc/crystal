---
name: "@repo/perf architecture"
description: "Architecture and API docs for @repo/perf"
globs: "testing/perf/**"
applyTo: "testing/perf/**"
---

# @repo/perf

A headless performance harness for the Crystal editor. It drives real editor
gestures — the same interaction code paths a user's pointer and keyboard
trigger — against `@repo/product`, and reports **work counts**, not elapsed
time.

> In progress. The editor boots, its frames are steppable and counted, and a
> scenario script can drive real input through it; the scenario RUNNER that
> loads a scene, executes a script, and turns the result into an assertion
> lands in a later task.

## Why counters, not timings

A work count — deltas serialized, tiles scheduled, chrome records emitted,
nodes touched — is a function of the scene and the script that drives it.
Running the same script against the same scene produces the same count every
time, on any machine. Elapsed milliseconds are not: a shared CI runner has
noisy neighbors, thermal throttling, and scheduling jitter that a wall-clock
number cannot distinguish from a real regression. Counting work instead of
timing it is what makes a performance assertion reproducible in CI rather than
merely plausible on one engineer's machine.

Timings still have a place — they're what a human ultimately cares about —
but they belong in a manual/profiling flow, not in this harness's pass/fail
gate.

## The boundary rule

This harness is a **host**, not a shortcut into the renderer's internals. It
may only supply implementations of the interfaces `@repo/product` and
`@repo/renderer` already accept as injected dependencies — `RenderCoreHost`,
`CanvasStateProvider`, `PresenceProvider`, and their siblings. Counting hooks
live inside those implementations (e.g. a `RenderCoreHost` that counts the
deltas and render requests it receives).

It must **never** construct product internals directly — no `new
DeltaSerializerV2()`, no `new ChromeProducer()`, no `new DirtyTracker()` in
this package. Reaching past the injection seam would let the harness observe
(or depend on) internal wiring the product is free to refactor, and would stop
measuring what a real host actually sees. If a count the harness needs isn't
observable through an existing injected interface, that's a gap in the
interface's contract to close at its owner — `@repo/renderer` or
`@repo/product` — not a reason to import the internal class here.

## Environment

`src/env/setupEnv.ts`, `src/env/jsdomSetup.ts` and `src/env/frameQueue.ts`
supply the deterministic DOM surface and drainable `requestAnimationFrame`
queue the boot depends on to start and to be steppable one frame at a time.
`installJsdomStubs` stubs
exactly three jsdom gaps the engine hits unguarded — `ResizeObserver`,
pointer-capture methods, and `getBoundingClientRect` — plus two properties
(`devicePixelRatio`, and the container's `clientWidth`/`clientHeight`, both
`0` under jsdom by default). `createFrameQueue` replaces
`requestAnimationFrame`/`cancelAnimationFrame` with a queue that swaps its
backing array out before running callbacks, so a callback that re-arms itself
lands in the next flush rather than looping forever within the current one.

**Known fidelity gap — label measurement:** `canvas.getContext('2d')` returns
`null` under jsdom (jsdom does not implement it without the optional native
`canvas` package), so the engine's chrome label measurer falls back to zero
width. The measurer is not injectable from outside the engine, so any counters
this harness produces that are sensitive to label geometry are not faithful —
read them accordingly. This is a recorded limitation, not something later tasks
should attempt to shim.

**Known fidelity gap — cancellation:** `createFrameQueue`'s
`cancelAnimationFrame` is a no-op. A frame the driver cancels therefore stays
queued and still runs on the next flush. Nothing reaches it today —
`RenderCoreFrameDriver` cancels only in `destroy()`, after which no flush
follows — and the direction is safe: an uncancelled frame can only ADD work to
a count, never remove it. It could not, in particular, have produced the idle
zero recorded below. Worth closing before any scenario cancels a frame and
keeps measuring.

## Booting the editor

`src/boot/bootEditor.ts` starts the REAL editor: `WorkspaceDoc.createEphemeral`
(the production factory — unpooled, unpersisted, no IndexedDB) with a pinned
`clientId`, the product's own `createStateProvider` over it, the product's own
`presenceProvider`, the product's own plugin registration
(`createRenderCoreEngine`), and a `RenderCoreHost` that counts instead of
rasterizing. It returns the document, the canvas, the live counters, a
`flushFrames(n)` that runs exactly `n` animation frames, `pending()` (how many
callbacks are queued but not yet run — 0 means the loop went back to sleep),
`setViewport(viewport)` (moves the camera through the exact
`CanvasStateProvider` the engine was `init`-ed with — the same interface a real
wheel/pinch gesture calls, invoked directly instead of synthesizing wheel
deltas), a counter reset, and a `destroy()`.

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
resolve anything — `setCurrentDoc(doc)` and `attachSceneGraph(page.sceneGraph)`
— are process-global module state, so `destroy()` undoes both. It does not seed
the active-page store: `getActivePageId` resolves the mounted page through
`findScenePage`, which is the same path the product's own non-React test helper
relies on.

### What `destroy()` does not unwind — and what resets it

`destroy()` unwinds only what `bootEditor` itself published. The product's
editor is a module-scoped singleton in several more places, all of which
survive a boot/destroy cycle inside a single vitest worker. `bootEditor` opens
by calling `resetModuleGlobals()` (`src/env/resetGlobals.ts`) to put them back.

**This is the harness's central claim, so it is measured rather than argued.**
One script — boot, add a rect at a fixed world position, click its centre,
count the chrome — run twice in one process, *before* any reset existed:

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

1. **Nine Zustand stores**, each a module-level `create(...)` — `scene`,
   `selection`, `viewport`, `tools`, `theme`, `frameLock`, `activePage`,
   `editing`, `canvasPreferences`: exactly the nine `createStateProvider`'s
   `subscribe` fans out over, which makes them the complete set of product
   state the engine can observe. Restored via zustand's `getInitialState()`, so
   the reset cannot drift from any store's shape.
2. **`creationPropertyMemory`** — the session-sticky creation-property
   singleton. A boot that draws a 240 × 160 frame leaves the next boot's
   click-created frame at 240 × 160. Its own `resetAll()` also clears the
   `sessionStorage` behind it.
3. **`stateProvider`'s `cachedTheme` / `cachedThemeResult`** — a module-level
   memo whose key (`theme|pattern|color`) does *not* cover the computed-style
   colors it stores, so it can serve a second run colors resolved against the
   first run's document. Those colors ride the chrome wire.

What is deliberately **not** reset, each measured and found not to move a
counter — resetting them would state a dependency the evidence does not support:

- **`generateId()`'s counter** (`@repo/shared`). Node ids genuinely differ
  between runs (`1,2,3` then `4,5,6`), but the delta interns ids to integers so
  the string never reaches the wire: seven runs spanning ids 1–18, plus one
  forced to 40-character ids, all produced `deltaBytes` 297.
- **`Math.random()` jitter** in `jittered-fractional-indexing`, reached through
  `@repo/engine`'s `FractionalIndex`. `sys:index` keys vary run to run in
  content *and length* (`a0vHb3n`, `a1zxUPoqG`, `ZzCT0rz`) with `deltaBytes`
  unmoved — REORDER records carry interned ids, not index strings. Stubbing
  `Math.random` globally would be a large hammer for a quantity nothing
  measured depends on.
- **`setAssetByteResolver`** (`@repo/renderer`) and the scene store's stale
  `graph` pointer. Both are overwritten by the next boot before any frame is
  measured — `createRenderCoreEngine` re-installs the resolver,
  `attachSceneGraph` replaces the graph slot wholesale.

`src/env/setupEnv.ts` is a separate concern with the same flavour: a vitest
`setupFiles` entry, because zustand's `persist` resolves its storage once when
the store module is imported, so the `localStorage` this environment lacks has
to exist *before the product loads* rather than before each boot.

`clientId` is pinned to `1`. An unpinned Yjs client id changes the varint width
baked into every scalar write, which moves delta byte counts with no product
change behind it.

**Measured, empty workspace, 1200 × 800 @ dpr 1:** the first frame pushes one
BULK delta of 12 bytes (the header alone — the page has no nodes), 36 bytes of
chrome, one `setViewport`, and one `render`. Then the loop sleeps: ten further
flushes run zero callbacks and issue zero renders. Adding one rect and flushing
again wakes exactly one frame carrying a 103-byte INCREMENTAL delta. That last
case is a test rather than a note because it is what separates ASLEEP from
DEAD: an engine that woke once and then lost its wake source satisfies both of
the other two.

## Scenario scripts

`src/script/types.ts` defines a `Script` (`{ id, scene, steps }`) as DATA — a
`Step` union of `pointer`, `key`, `camera`, `idle`, and `settle`. `scene` names
a `SCENE_MANIFEST` id; it is inert to the interpreter itself, read by whatever
loads the scene before running the script (a later task's scenario runner),
not by `runScript`.

`src/script/runScript.ts` interprets one `Script` against a `BootedEditor`,
returning one `StepOutcome` (`{ phase, executed, skipReason?, note? }`) per
step, in order:

- **`pointer`** dispatches a real `pointerdown` at `from`, `steps` interpolated
  `pointermove`s ending EXACTLY at `to` (the last move IS `to`, not a point
  approaching it), then `pointerup` at `to` — `flushFrames(1)` after each, so a
  20-step drag drives 22 real frames, the same granularity a real pointer
  stream drives the engine at.
- **`key`** dispatches `keydown` (`repeat` times, each `flushFrames(1)`
  between, `event.repeat` true after the first) then one `keyup`, on `window`
  — where `KeyboardEmitter` (`@repo/renderer`) listens, live under headless
  boot because `createRenderCoreEngine` starts it inside `engine.init`. Known
  gap: Cmd+D duplicate and arrow-key nudge are React hooks
  (`useDuplicateKeyboard`, mounted by the editor's `Provider.tsx`) that
  `bootEditor` never renders, so a `key` step cannot reach them — only
  renderer-level shortcuts (Delete, Escape, boolean ops, …) are reachable.
- **`camera`** calls `BootedEditor.setViewport({ x, y, scale })` — moving the
  camera to an EXACT target through the same `CanvasStateProvider.setViewport`
  a real wheel/pinch gesture calls, rather than synthesizing the wheel deltas
  that would be needed to land on a precise value — then `flushFrames(frames)`.
- **`idle`** is `flushFrames(frames)` with no input: silence, on purpose. It is
  a first-class step because the silent tail after a gesture is where "the
  loop never went back to sleep" lives, and a script that stops at the last
  input event cannot see it.
- **`settle`** flushes one frame at a time until `pending()` reports zero (the
  loop quiesced on its own) or `maxFrames` is reached, then reports WHICH of
  the two ended it in `note` — a capped run and a quiesced run are different
  facts, and a caller measuring "time to quiescence" needs to know it never
  got there rather than read a capped run as a fast one.

A step whose `kind` this interpreter has no handler for — a future/foreign
target's step, or one reached only by bypassing the type system — is recorded
as an explicit `{ executed: false, skipReason }` rather than silently doing
nothing. Silent skipping is the dangerous failure mode: a target that quietly
skips work emits a SMALLER count, which reads as an improvement. `runScript`
never throws.

## How to run it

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
assumptions without a real browser.
