# Dev AI and WASM Runtime Safety Design

## Goal

Close the remaining lifecycle and build-cache races without changing the pinned
`glaze-ai` revision: a replacement workspace must receive a new live autocomplete
run, failed workspace bootstrap must tear down development AI, and every native or
web development consumer must execute the inexpensive WASM fingerprint check.

## Development AI lifecycle

`startDevAi` continues to use only the published `@repo/ai/runtime` API. Each
workspace start creates a session with two distinct cancellation sources:

- the caller's workspace `AbortSignal`, which represents workspace teardown;
- an internal `AbortController`, which represents supersession by a later start.

A new session synchronously cleans the previous session. Cleanup aborts the
owned experiment, disposes its AI installation, and cancels any pending
replacement wait. The new session then waits until `listActiveRuns()` contains
no autocomplete run, because `stopExperiment` only aborts and the real runtime
removes its active entry asynchronously in the runner's `finally` block.

The wait uses one short timer at a time and an abort listener, not a synchronous
spin. Every timer and listener is removed when the condition succeeds, either
cancellation source aborts, or the deadline expires. Deadline expiry fails the
start and cleans the session; it never starts a duplicate. Before install and
before run, the session rechecks both cancellation sources and ownership, so a
superseded waiter cannot become active later.

An integration test uses the real runner and experiment registry with a
controlled autocomplete flow whose abort cleanup is deliberately delayed. It
proves the second workspace stays pending while the aborted entry remains, then
receives a distinct non-aborted run after the old entry disappears.

## Bootstrap error cleanup

The hook's rejection handler snapshots whether cancellation was already
intentional. It then aborts the bootstrap controller before publishing any
error. This shared signal tears down the Dev AI session and surface even when a
later bootstrap stage fails. If cancellation was already intentional, the
rejection stays quiet; otherwise the original error is logged and exposed in
the hook's error state.

A DOM regression makes bundled-font bootstrap reject after `startDevAi` has
received the signal. It asserts that the signal is aborted and the genuine
failure remains visible.

## Turbo and WASM validation

The fingerprint remains the source of truth and its unchanged fast path remains
cheap. Turbo must not bypass that runtime check, because resolved rustc, cargo,
and emcc versions are not repository files and therefore cannot all participate
in Turbo's static hash.

- `build:wasm` and `ensure:wasm` are uncacheable.
- Native `build:macos` and `build:ios` are uncacheable so a cached consumer
  cannot skip its dependency graph entirely.
- Both WASM tasks declare `RUSTFLAGS` as an environment input for transparent
  dry-run diagnostics, while correctness still comes from executing ensure.
- `web#dev` depends on `ensure:wasm`, not the always-building task, preserving
  the fingerprint fast path while removing the same tool-version bypass.

Architecture tests parse the Turbo config and assert those invariants. Manual
`turbo --dry=json` verification confirms the resolved tasks are uncacheable and
declare `RUSTFLAGS`; real direct and native prepare commands verify the build and
fast paths.

## Constraints

- Do not edit or advance `.private/glaze-ai`.
- Do not introduce raw React `useEffect`.
- Produce exactly one final focused commit containing tests, implementation, and
  this design/plan documentation.
- Update `.superpowers/sdd/task-3-report.md` after commit; it remains ignored.
