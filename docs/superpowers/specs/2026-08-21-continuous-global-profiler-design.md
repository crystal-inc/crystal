# Continuous Global Profiler Design

**Status:** Approved for implementation

**Date:** 2026-08-21

## Summary

Turn the existing canvas-scoped editor devtools into a product-wide development profiler that can be opened from every route, including the dashboard. A recording continuously journals React commits and, while the canvas is active, render-core frames to a native NDJSON file. The file is flushed in small batches so a severe UI stall still leaves the preceding evidence on disk.

The standalone React DevTools connector remains an opt-in debugging aid, but it is not part of this recording path and is not required to capture a profile.

## Problem

The current performance panel is mounted inside `EditorCanvasRoot`, so it does not exist on dashboard routes. Its recording buffer also lives in the webview and is exported only after the user successfully clicks `stop + export`. That fails for the current investigation in two ways:

- standalone React DevTools adds enough overhead that the native app can become unusable before a recording completes;
- a severe main-thread stall can prevent the final export action and lose the in-memory evidence.

The current NDJSON captures render-core work but cannot directly answer whether a toolbar interaction spent its time in React, which product region committed, or how expensive that commit was.

## Goals

- Make the development profiler available on every product route through the existing `Cmd/Ctrl+Shift+P` shortcut.
- Record React commits without requiring standalone React DevTools.
- Continue recording when the profiler panel is closed or the user navigates between dashboard and editor routes.
- Journal data to a native file throughout the session rather than exporting only at the end.
- Preserve render-core frame metrics when a canvas is active.
- Correlate React and render-core records on the same `performance.now()` time base.
- Bound the observer overhead with in-memory batching and a fixed flush cadence.
- Keep all UI and React instrumentation out of production bundles and expose no arbitrary-path native write primitive.

## Non-goals

- Do not reproduce the complete React DevTools component tree or its "why did this render" prop diffing.
- Do not profile a production build in this iteration.
- Do not make render-core metrics available when no canvas engine exists; dashboard recordings contain React records only.
- Do not stream profiles to an HTTP collector or require a helper process.
- Do not replace the existing rolling performance readouts, spike list, or Logs tab.
- Do not accept a filesystem path or filename from webview code in the native append commands.

## User experience

### Opening the profiler

In a development build, `Cmd/Ctrl+Shift+P` opens the profiler from the dashboard, editor, bench routes, and canvas. The panel is mounted once at the product runtime boundary rather than inside `EditorCanvasRoot`, so route changes do not destroy its controller or an active recording.

The panel keeps its current draggable window, Performance and Logs tabs, position persistence, and close behavior. Closing the panel hides the UI only; it does not stop an active recording.

### Starting a recording

The Performance tab exposes one `record` action regardless of render-core availability. Starting it:

1. asks the native host to create a timestamped `crystal-profile-*.ndjson` session file;
2. displays the returned absolute path and a recording indicator;
3. clears the session counters and arms both React and render-frame collection;
4. starts measurement sequence numbers at `1`; the native begin command has
   already written and flushed `session-start` as sequence `0` before returning.

The native host creates the file in the user's Downloads directory when that directory is available. If it is not, it falls back to a `profiles` directory below Tauri's application log directory and returns that path to the UI.

If file creation fails, recording does not arm and the panel displays a compact error. It must not silently fall back to an in-memory-only session.

### During a recording

React commit and render-frame records first enter a small in-memory queue. Every 250 ms, or when the queue reaches a fixed maximum batch size, the recorder sends one NDJSON batch to the native writer. The native writer appends the bytes and flushes the buffered file after every accepted batch.

At most the current unflushed JavaScript batch is at risk if the webview freezes. A stalled event loop cannot create new React commit callbacks, but every batch acknowledged before the stall remains in the file.

The panel displays total React commit and render-frame counts. On a dashboard route it labels render-core as inactive while React recording continues normally. When an editor canvas mounts during the same session, render-frame records begin without restarting the recording; they stop when the canvas unmounts.

### Stopping and recovery

`stop` disarms new records, flushes any remaining JavaScript batch, then asks the native writer to flush and close the file. The completed path remains visible in the panel.

If the webview reloads, crashes, or the user force-quits Crystal, the already flushed NDJSON remains readable. The final `session-stop` record may be absent; offline readers treat that as an interrupted capture rather than invalid data.

## Architecture

### Global profiler shell

`EditorDevtools` moves from `EditorCanvasRoot` to the development-only product runtime boundary beside the product-wide toast host. Its behavior becomes route-independent; a clearer internal name may be introduced if it improves the touched module, but visible labels and the shortcut remain stable in this change.

`usePerformanceTab` remains mounted for the lifetime of the product runtime. The hook continues to own rolling render-core presentation state, while recording lifecycle moves behind a focused session recorder so opening or closing the panel cannot affect persistence.

The Performance tab renders React session controls and status even when `ProfilerBackend` is `loading`. Existing render-core charts remain conditional on the render-core backend.

### React instrumentation

A DEV-only `ReactProfilerBoundary` wraps selected product regions with React's public `<Profiler>` component and publishes its `onRender` payload to a module-level commit bus. Production renders children directly and excludes the bus through the build-time `import.meta.env.DEV` branch.

Initial boundary IDs are deliberately coarse and hierarchical:

- `product` — the product runtime below global providers;
- `route` — the currently selected route screen;
- `dashboard` — dashboard shell and route content;
- `editor` — the primary editor shell;
- `canvas` — the canvas root and engine-owned children;
- `toolbar` — the complete primary toolbar;
- `toolbar-tools` — the main tool-selection bar;
- `toolbar-actions` — the trailing actions bar.

Each `react-commit` record carries the boundary ID, React phase, actual duration, base duration, start time, commit time, and wall-clock session-relative sequence. Nested boundaries intentionally produce overlapping duration records; offline analysis uses them to narrow cost from product to toolbar group rather than summing them as independent work.

The implementation uses only the public React Profiler callback. It does not depend on `__REACT_DEVTOOLS_GLOBAL_HOOK__` or a private React DevTools protocol.

### Recording session and batching

A focused product-side recorder owns:

- `idle | starting | recording | stopping | failed` session state;
- the native session identifier and returned path;
- a monotonic record sequence;
- the pending serialized record queue;
- count summaries for the panel;
- the 250 ms flush timer and maximum batch threshold;
- subscriptions to the React commit bus and render frame bus.

There is at most one in-flight append. If another flush is requested while it is pending, the queued records stay buffered and are included in the next append. This preserves record order and prevents a slow native filesystem from creating an unbounded promise fan-out.

The recorder caps the pending queue. Reaching the cap forces a flush; if the native append remains unavailable and the hard cap is exceeded, the recorder emits one `records-dropped` record with the count when writing resumes. The UI also surfaces the dropped count. Measurement must not grow memory without bound during a filesystem failure.

### Native writer

The native app exposes a narrow debug-profile capability through `ClientHost` rather than importing Tauri APIs into shared product code. The native implementation delegates to three Tauri commands:

- begin a session and return an opaque session ID plus the chosen path;
- append an NDJSON batch to that active session;
- finish and close the active session.

The Rust side owns the file handle in managed state. It generates the filename and directory itself, accepts only the opaque current session ID and record bytes, rejects stale IDs, and permits only one active writer. A new begin request closes any abandoned active writer before creating a new timestamped file.

The begin command also writes and flushes `session-start` as sequence `0` before
returning. Product-side measurement records therefore start at sequence `1`, so
even an immediate webview freeze leaves a self-describing file.

The commands and managed writer state are compiled only for debug builds. The shared host capability is optional so the web app and production-native hosts remain valid; a missing capability disables continuous recording with an explanatory status rather than falling back silently.

Native file operations run off the UI thread. Append order is serialized by the writer state, and each successful append flushes its buffered bytes before it acknowledges the webview.

## NDJSON schema

Every line is a self-contained discriminated record with schema version `1`, a session ID, monotonically increasing `seq`, and `timestampMs` on the webview `performance.now()` clock where applicable.

Record kinds:

- `session-start` — schema version, session ID, wall-clock start, platform, and app build metadata;
- `react-commit` — React boundary ID, phase, actual/base duration, start time, and commit time;
- `render-frame` — the complete existing `ProfilerFrameRecord` payload nested under `frame` without dropping any fields;
- `records-dropped` — source and number of records discarded by a bounded queue;
- `session-stop` — wall-clock finish and final counters.

The existing manual `render-metrics-*.ndjson` export keeps its current flat frame-only schema for backward compatibility. The new continuous `crystal-profile-*.ndjson` is a separate typed session format. Offline tools must branch on `kind`; they must not add nested Profiler durations together because boundaries overlap.

## Error handling

- Begin failure leaves the recorder idle/failed and shows the error without collecting data.
- Append failure retains the unsent batch for bounded retry and marks persistence degraded in the panel.
- A stale or unknown native session ID is terminal for that webview session; the UI stops recording and preserves the last confirmed path.
- Stop waits for the in-flight append, drains the remaining queue, and then closes the writer.
- Route changes and panel visibility changes do not alter recording state.
- A second start request while recording is ignored by the UI and rejected defensively by the recorder.
- An interrupted file without `session-stop` remains a valid partial capture.

## Performance constraints

- No Tauri invoke occurs inside React's `onRender` callback.
- Commit callbacks only normalize a small fixed payload and enqueue it.
- Normal filesystem traffic is capped at four append calls per second unless the maximum batch size forces an earlier flush.
- There is only one append promise in flight.
- React boundaries are limited to the listed diagnostic regions; individual leaf components are not wrapped initially.
- No profiling bus work occurs while a session is not recording beyond a listener-set emptiness check.

## Testing and verification

### Product tests

- the global devtools shell is mounted at the product runtime and absent from `EditorCanvasRoot`;
- `Cmd/Ctrl+Shift+P` opens it on a dashboard route and on an editor route;
- dashboard recording remains enabled while render-core charts report inactive;
- closing the panel does not stop an active session;
- route changes preserve the same recording session;
- React Profiler callback payloads serialize to `react-commit` records;
- render-frame records retain the complete existing frame payload;
- batching preserves order, allows only one append in flight, flushes on cadence/size, and drains before stop;
- begin and append failures produce bounded, visible failure states;
- queue overflow emits a dropped-record account rather than growing indefinitely.

### Native tests

- begin creates a new file only in the owned Downloads/fallback directory and writes a session start;
- append accepts the current opaque ID, rejects a stale ID, preserves byte order, and flushes;
- finish flushes, closes, and returns the final path;
- beginning after an abandoned session closes the previous writer safely;
- generated names cannot overwrite an existing capture;
- release builds do not register the debug writer commands.

### Manual verification

1. Start native dev without `CRYSTAL_REACT_DEVTOOLS` and without the standalone React DevTools process.
2. On the dashboard, open the panel with `Cmd+Shift+P`, start recording, interact with dashboard controls, and confirm `react-commit` lines appear in the file before stopping.
3. Navigate into an editor without stopping. Confirm the same file gains both `react-commit` and `render-frame` records.
4. Reproduce toolbar lag, force-close the app if necessary, and confirm the previously acknowledged batches remain parseable.
5. Restart, record with the panel closed, reopen it, and confirm the session and counters continued.
6. Build a production-native bundle and verify the profiler UI, React boundaries, and native debug commands are absent.

## Acceptance criteria

- The profiler opens from the dashboard and every editor route with the existing shortcut.
- A recording creates and continuously grows a visible NDJSON file without an external helper process.
- Dashboard interactions produce React commit records even though no canvas exists.
- Canvas sessions add the existing full render-core frame payload to the same capture.
- Closing the panel or changing routes does not stop recording.
- A severe stall or forced app termination leaves all previously flushed batches readable.
- The recording path adds no Tauri invoke inside React commit callbacks and no unbounded queue or concurrent append fan-out.
- Production builds contain neither the profiler UI/instrumentation nor callable native writer commands.
