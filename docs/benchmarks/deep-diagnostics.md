# Development renderer diagnostics

Open **Cmd+Shift+P → Performance → record** in a native development build. Recording writes the existing `crystal-profile-*.ndjson` file shown in the panel. Close the panel if it obstructs the interaction; recording stays active until **stop**. Stop before comparing performance with instrumentation disabled. Normal text logs in the Logs tab are a separate instrument.

The extra probes are compiled out of release Rust and production JavaScript. In development, new text clocks/counters and queue timing activate only during an explicit profile recording. The fixed-size native collector holds no document text, images, paths, or arbitrary per-node payloads. Existing coarse metrics and GPU polling have their existing behavior; this feature does not claim those older instruments are absent in every build.

## What the recording contains

Native **site 19**, `rust.render.diagnostics`, writes 243 numeric facts for each successfully presented frame while recording. It captures at the native frame owner, independently of JavaScript polling and pending commits. Sixteen bounded shards share `nativeFrameId`; `count` is a one-based shard ordinal and `sampleTotal` is the expected number of metrics. Every value, including zero, is explicit. Metric IDs, names and units are in `packages/render-core/schema/profiler-trace-v2.json` under `diagnosticMetrics`.

Facts include all existing scalar frame/paint counters, native cycle phases, and deeper base/instance-text preparation: nodes and instances visited, normalized records, candidates, cache hits and classified misses, layouts, deferrals, removals, reindex work, and disjoint traversal/preparation/retention/layout/reindex timings. Visit counts are work counts, not unique document objects. Some counters legitimately remain zero for passes that do not own that operation.

Native **site 18**, `ts.native.queue-timing`, records JavaScript queue admission-to-dispatch wait, surviving coalesced-update wait, dispatch-to-ack duration, total age, backlog and command category. IPC service duration ends at JavaScript promise acknowledgement (or active queue closure) and is not a direct GPU or display latency measurement. Dispatch events omit service duration; zero is not used for an unfinished measurement. Interactions collect operation counts only inside their own routing scope, excluding unrelated work between events.

Development `ReadFrameMetrics` reads the latest completed snapshot without forcing the renderer to finish pending drawing. Pixel/content readbacks retain their completion semantics. Existing GPU timing may still be armed by the legacy metrics reader; GPU elapsed is not proof of GPU busy time.

## Tile and composition attribution

The native function collector now covers 32 scopes. Each reports calls, inclusive time, self time (excluding nested scopes), and maximum single-call time. The 16 additional scopes split tile scheduling, settle retiling, tile batch iteration, per-tile work, surface acquisition and allocation, rasterization, bleed, fingerprinting, per-tile flush, eviction, composition, visible-tile composition, chrome composition, and final submission. Existing shape, text, instance, and tile-paint scopes remain intact.

Use `tile_phase → tile_batch → tile_work` to account for the whole tile phase, then inspect surface, raster, fingerprint and flush scopes. A large `tile_batch.self_us` points to iteration/deadline overhead; `tile_work.self_us` is glue outside its children. `tile_paint.self_us` still includes query/orchestration outside surface acquisition and raster. Composition self time includes other overlays/glue. These are boundaries for the next investigation, not a claim that every internal Skia operation is measured.

Do not sum parent and child inclusive times. Flush/submission scopes measure CPU wall time at the graphics API boundary: they do not distinguish driver work from waiting for GPU completion. A zero-call scope was not entered in that frame; it is not a measured zero-cost operation. Inspect `function.dropped_scopes` before relying on self-time attribution.

The collector is fixed-size and recording-gated, without per-call console output or allocations. All new Rust probe call sites compile out of release. Existing metric IDs are unchanged, including dropped scopes at ID 179; new facts occupy IDs 180–243. The trace drain budget derives from the catalog size so a frame without a new commit can still deliver all detail shards.

## Analyze

From the repository root:

```sh
pnpm --silent profiler:analyze-deep -- /absolute/path/crystal-profile-123.ndjson
```

The analyzer names metrics, joins details by session/producer/frame, and reports incomplete frames explicitly. It computes metric percentiles only from complete detail sets. Native frame-summary durations remain a separate population. Queue timing remains separate from native phase duration. It never adds nested React profiler callbacks into a render-time total.

For historical captures, pass `--schema /path/to/the/catalog/from/that/build.json`; the current catalog expects all 243 facts. This does not rewrite old recordings.

The record and sink buffers are bounded. A saturated sink can lose diagnostic records; loss bookkeeping and missing-shard detection expose that degradation. A file being written may end with an incomplete line or frame; take a snapshot ending at a newline or stop recording for a stable analysis. The analyzer accepts files up to 128 MiB. Its result does not replace `profiler:qualify` for trace integrity, clock synchronization or absolute latency eligibility. Frames wholly absent from both timing and diagnostics still require the trace sequence/loss checks.

## Measurement limits

Run one named action at a time on Modern 10k, with the same viewport and cache state. Record loading separately. These are development timings; a successful presentation submission is not a measured photon reaching the display.

Deep instrumentation has a cost. A five-round warm five-node text-cache probe measured median 10.919 ms disabled versus 15.760 ms enabled over 2,000 batches: approximately 2.42 microseconds added per batch, around 44% for that tiny workload. This is collector characterization, not the overhead of the complete 10k capture. Re-run the ignored `text_diagnostics_warm_batch_observer_cost` test or a representative application scenario when changing probe depth. Never claim a renderer speedup from an instrumented/uninstrumented comparison.

### Tile probe verification (2026-09-18)

The native Metal library suite passed 1,099 tests (six ignored). A new mixed-1k offscreen Metal test verifies byte-identical pixels with recording enabled/disabled, zero scope drops, nested timing invariants, and one flush probe per painted tile. Release compilation and the native development build passed.

The ignored nested-scope observer microbenchmark measured disabled/enabled pairs of 43.5/433.5, 53.1/398.6, and 38.8/359.6 ns per two-scope pair (roughly 0.32–0.39 microseconds added per pair). This is development collector overhead on this host, not a renderer speedup or a bound on full-scene recording overhead.

A live native mixed-10k recording (`crystal-profile-1789747633110.ndjson`, fit-canvas smoke test) produced 108/108 complete frames with 243 facts each, no analyzer issues and zero dropped scopes. Its largest tile phase was 32.241 ms: raster accounted for 22.943 ms and per-tile flush for 0.378 ms. This validates the transport and attribution, not the source of the earlier rare 300 ms stalls; a representative zoom recording is still needed.
