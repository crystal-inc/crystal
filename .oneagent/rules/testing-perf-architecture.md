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

> Scaffold only. This package currently exports nothing but a version
> constant; the harness itself (scenario scripts, gesture drivers, and the
> counters below) lands in a later task.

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
