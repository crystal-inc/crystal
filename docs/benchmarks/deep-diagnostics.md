# Development renderer diagnostics

Open **Cmd+Shift+P → Performance → record** in a native development build. Recording writes the existing `crystal-profile-*.ndjson` file shown in the panel. Close the panel if it obstructs the interaction; recording stays active until **stop**. Stop before comparing performance with instrumentation disabled. Normal text logs in the Logs tab are a separate instrument.

The extra probes are compiled out of release Rust and production JavaScript. In development, new text clocks/counters and queue timing activate only during an explicit profile recording. The fixed-size native collector holds no document text, images, paths, or arbitrary per-node payloads. Existing coarse metrics and GPU polling have their existing behavior; this feature does not claim those older instruments are absent in every build.

## What the recording contains

Native **site 19**, `rust.render.diagnostics`, writes 114 numeric facts for each successfully presented frame while recording. It captures at the native frame owner, independently of JavaScript polling and pending commits. Eight bounded shards share `nativeFrameId`; `count` is a one-based shard ordinal and `sampleTotal` is the expected number of metrics. Every value, including zero, is explicit. Metric IDs, names and units are in `packages/render-core/schema/profiler-trace-v2.json` under `diagnosticMetrics`.

Facts include all existing scalar frame/paint counters, native cycle phases, and deeper base/instance-text preparation: nodes and instances visited, normalized records, candidates, cache hits and classified misses, layouts, deferrals, removals, reindex work, and disjoint traversal/preparation/retention/layout/reindex timings. Visit counts are work counts, not unique document objects. Some counters legitimately remain zero for passes that do not own that operation.

Native **site 18**, `ts.native.queue-timing`, records JavaScript queue admission-to-dispatch wait, surviving coalesced-update wait, dispatch-to-ack duration, total age, backlog and command category. IPC service duration ends at JavaScript promise acknowledgement (or active queue closure) and is not a direct GPU or display latency measurement. Dispatch events omit service duration; zero is not used for an unfinished measurement. Interactions collect operation counts only inside their own routing scope, excluding unrelated work between events.

Development `ReadFrameMetrics` reads the latest completed snapshot without forcing the renderer to finish pending drawing. Pixel/content readbacks retain their completion semantics. Existing GPU timing may still be armed by the legacy metrics reader; GPU elapsed is not proof of GPU busy time.

## Analyze

From the repository root:

```sh
pnpm --silent profiler:analyze-deep -- /absolute/path/crystal-profile-123.ndjson
```

The analyzer names metrics, joins details by session/producer/frame, and reports incomplete frames explicitly. It computes metric percentiles only from complete detail sets. Native frame-summary durations remain a separate population. Queue timing remains separate from native phase duration. It never adds nested React profiler callbacks into a render-time total.

The record and sink buffers are bounded. A saturated sink can lose diagnostic records; loss bookkeeping and missing-shard detection expose that degradation. A file being written may end with an incomplete line or frame; take a snapshot ending at a newline or stop recording for a stable analysis. The analyzer accepts files up to 128 MiB. Its result does not replace `profiler:qualify` for trace integrity, clock synchronization or absolute latency eligibility. Frames wholly absent from both timing and diagnostics still require the trace sequence/loss checks.

## Measurement limits

Run one named action at a time on Modern 10k, with the same viewport and cache state. Record loading separately. These are development timings; a successful presentation submission is not a measured photon reaching the display.

Deep instrumentation has a cost. A five-round warm five-node text-cache probe measured median 10.919 ms disabled versus 15.760 ms enabled over 2,000 batches: approximately 2.42 microseconds added per batch, around 44% for that tiny workload. This is collector characterization, not the overhead of the complete 10k capture. Re-run the ignored `text_diagnostics_warm_batch_observer_cost` test or a representative application scenario when changing probe depth. Never claim a renderer speedup from an instrumented/uninstrumented comparison.
