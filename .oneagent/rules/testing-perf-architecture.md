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

> In progress. The editor boots and its frames are steppable and counted; the
> scenario scripts and gesture drivers that turn that into an assertion land in
> later tasks.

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

`src/env/jsdomSetup.ts` and `src/env/frameQueue.ts` supply the deterministic
DOM surface and drainable `requestAnimationFrame` queue the boot depends on to
start and to be steppable one frame at a time. `installJsdomStubs` stubs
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
`flushFrames(n)` that runs exactly `n` animation frames, a counter reset, and a
`destroy()`.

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

### What `destroy()` does not unwind

`destroy()` unwinds only what `bootEditor` itself published. The product's
editor is a module-scoped singleton in several more places, and every one of
them survives a boot/destroy cycle inside a single vitest worker:

1. **Nine Zustand stores**, each a module-level `create(...)` — `scene`,
   `selection`, `viewport`, `tools`, `theme`, `frameLock`, `activePage`,
   `editing`, `canvasPreferences`. These are exactly the nine
   `createStateProvider`'s `subscribe` fans out over, so anything a gesture
   writes into them is visible to the next boot.
2. **`useSceneStore.graph` still references the DESTROYED graph.**
   `attachSceneGraph` returns only the `subscribeAll` unsubscribe; it never
   nulls the slot. The stale reference lives until the next
   `attachSceneGraph` overwrites it.
3. **`creationPropertyMemory`** — the session-sticky creation-property
   singleton. A boot that draws a 240 × 160 frame leaves the next boot's
   click-created frame at 240 × 160.
4. **`stateProvider`'s `cachedTheme` / `cachedThemeResult`** — module-level
   memo of the last resolved theme.
5. **`setAssetByteResolver`** — a renderer-global that
   `createRenderCoreEngine` installs and nothing removes; it closes over
   `getCurrentDoc()`, so after teardown it resolves against `null`.

None of this affects the three boot tests, because none of them mutates
selection, viewport or tool, and each asserts only on counters the recording
host owns. It is a live determinism hazard the moment a scenario drives a real
gesture: two identical scripts could produce different counts purely from the
order the test file ran them in.

Closing it is the next task's deliverable, not a fix to make here. This list is
the inventory that task consumes.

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
