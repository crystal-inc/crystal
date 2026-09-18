# Mixed 10k: resource preparation, 2026-09-18

The measured change accelerates discovery of resources needed to paint new tiles. It does not retain old tiles for longer or alter tile replacement/compositing. Disappearing tiles during zoom remain a separate correctness issue.

## Cause and change

Resource discovery used the shared paint-region query, which eagerly built ancestor paint context even when the scene had no effects. It then passed geometry-only shapes through visibility and resource discovery. Ancestor context is now built when effects or painting consume it. Resource discovery admits actual consumers: text payloads, instances/variant references, image fields, and visible image fills. Spatial admission and blur expansion remain shared with tile painting. No additional persistent cache or invalidation exception was introduced.

## Controlled measurement

Baseline: `654ef2308`. Candidate: `9a391184b`. Release Rust, real Metal, `mixed-10k.delta.bin`, 2400 × 1600 pixels, DPR 2. Six paired process trials alternated A/B and B/A. Each process performed three rounds across nine scales: 18 preparation samples per version and scale.

| Scale | Before, median ms | After, median ms |
| ----- | ----------------: | ---------------: |
| 1.5%  |             5.686 |            4.021 |
| 1.8%  |             5.317 |            3.224 |
| 2.4%  |             4.487 |            2.592 |
| 3.6%  |             4.193 |            2.244 |
| 4.0%  |             3.326 |            2.187 |
| 5.3%  |             2.947 |            1.367 |
| 7.3%  |             1.765 |            0.961 |
| 18.9% |             0.565 |            0.270 |
| 100%  |             0.019 |            0.010 |

The timed operation is `prepare_resource_needs`, not a full frame, presentation, or input-to-display latency. Query/visibility probes run before preparation in both variants, so the experiment measures warmed-query work. Three settled viewports per process produced 36 readback hashes; all baseline/candidate pairs were byte-identical. Instrumentation and readback are outside the measured interval.

Do not compare these release stage timings directly with the development capture's 104.7 ms resource spike. The benchmark predates integration of main's text auto-size PR #148; it is evidence for the isolated resource change, not a new end-to-end measurement of the integrated application.

## Main integration

PR #148's canonical text measurements, auto-width spacing, overhang extents, and fallback-family selection are preserved. Writer-visible text revisions count accepted wire UPSERTs, including identical payloads. Paragraph cache stamps instead track actual text inputs on a monotonic scene clock. Keeping those identities separate lets snapshots acknowledge the current writer revision without rebuilding unchanged paragraphs or reusing stale occurrence text.

Regression tests cover identical updates, kind changes, removal/reinsertion, recursive removal, bulk resets, and explicit payload snapshot revisions. The Metal regression verifies that snapshot geometry stays byte-identical while its writer revision advances and its paragraph remains reused. Another reproduced regression covers replacing a secondary face of the active fallback family without repeating its fallback flag: invalidation must use the logical family alias, while emoji identity remains a physical face alias.

## Validation

- Final integrated Rust library suite: 1,098 passed, 6 ignored.
- Integrated Metal goldens: 43 passed; PDF parity: 31; native API parity: 1; native render-host tests: 9; raster/measurement metrics: 8.
- Native host/application JavaScript suite: all 265 cases passed across the full run and the isolated rerun of the sandbox-blocked loopback test.
- Renderer suite: 2,716 cases passed in the full run, 1 skipped; 36 sandbox-blocked profiler CLI cases passed in the 43-case rerun with IPC access. The obsolete host test fixture was updated to the new measurement API; its four tests and the renderer typecheck passed.
- Six affected product suites: 40 cases passed across the initial run and the corrected panel-test rerun.
- Typechecks passed for renderer, product, native, and web. The native Rust application passed `cargo check`; the final WASM release build passed (gzip 4,448,048 bytes).

These checks do not establish a universal 16 ms frame bound or prove zoom no longer drops tile coverage. No new manual gesture comparison is claimed here.

Local raw timings, temporary probe source, pixel hashes, and detailed build/test logs are archived under the ignored `docs/superpowers/mixed10k-zoom-2026-09-18/resource-speed/` directory. The production resource patch is independently reviewable in `9a391184b`.
