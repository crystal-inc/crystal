# Crystal on Apple Silicon with Blood

This branch builds two variants of the macOS Metal renderer. Both include the
same pan and zoom changes from PR #1005. The default build uses Rust. The
`blood` Cargo feature links a Blood 0.0.30 static library into the same renderer.
There is no runtime switch or silent fallback after a Blood trap.

## What runs where

| Area                    | Blood                                                                                                                           | Rust and native libraries                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Scene                   | V2 decoding, persistent hierarchy, child order, batch insertion, cascade removal and traversal cursors                          | Rich shape payloads, pins, reverse resource indexes and borrowed hierarchy views                                    |
| Frame                   | Camera settling and prediction, admission, raster queue deadlines and completion                                                | Frame orchestration, scene queries, measurements and native paint calls                                             |
| Tiles                   | Grid membership and dirtiness, batch planning, texture residency and eviction, retained coverage and composition plans          | Surface and snapshot ownership, some zoom restoration and cross-pool pressure handling                              |
| Paint and resources     | Region clipping, draw order, occurrence precedence, program and animation policy, raster queue state, text and image scheduling | Some occurrence and cache preparation, Skia shaping, filters, rasterization, uploads and object lifetimes           |
| Presentation and export | Render demand, event transitions, ticket admission, submission order and export scheduling                                      | Typed messages, threads, synchronization, Metal and Skia bindings, readback, image encoding and krilla PDF emission |

The editor, Tauri shell and native graphics stack are shared. This is still a
hybrid renderer. Blood owns persistent data as well as policy, and Rust has
work beyond the native bindings. The feature compiles in the corresponding
implementation for each ported path. There is no second renderer running in
the background to supply the result.

The earlier hybrid is available at `f6e5dab598`. Use the same release profile,
fixtures and hardware when comparing it with this branch. The Rust reference
is available from either revision with the `metal` feature alone.

## Benchmark results

We compared the Rust renderer with the hybrid port on an Apple M1 with
16 GB of RAM, using Rust 1.96.0 and Blood 0.0.30 in release mode. Both
renderers include the same camera changes. The offscreen binaries came
from `21982e13f8` and the full desktop builds from `b6641c0e95`.

### Rendering the same frames

We replayed 268 frames per run on a 1600 × 1000 offscreen Metal surface.
The times below are median totals inside `RenderState::render`. Lower is
better. The budget clock advanced by a fixed amount per read while a
separate clock measured elapsed time. All 13 work counters matched for
every frame, including tiles painted, nodes visited and outstanding work.

| Scene                            |       Rust | Blood + Rust | Extra time with Blood | Rust wins |
| -------------------------------- | ---------: | -----------: | --------------------: | --------: |
| Generated document (`real-file`) | 1,012.6 ms |   1,198.4 ms |                 18.4% |      9/10 |
| Mixed scene (`mixed-10k`)        |   712.5 ms |   1,007.8 ms |                 41.5% |     10/10 |
| Flat scene (`flat-100k`)         |   841.5 ms |   1,556.4 ms |                 85.0% |     10/10 |

We alternated which renderer ran first and excluded one warm-up per
renderer and scene. macOS reported elevated memory pressure during much
of this series. We repeated it with normal memory pressure at every launch
and reversed the starting order. Rust won all 18 pairs in that repeat.

| Scene       |     Rust | Blood + Rust | Extra time with Blood | Rust wins |
| ----------- | -------: | -----------: | --------------------: | --------: |
| `real-file` | 983.5 ms |   1,165.7 ms |                 18.5% |       6/6 |
| `mixed-10k` | 720.3 ms |     974.3 ms |                 35.3% |       6/6 |
| `flat-100k` | 859.1 ms |   1,535.5 ms |                 78.7% |       6/6 |

The gap was largest during zoom. On `flat-100k`, the 60 zoom frames in
the first series took 766 ms in Rust and 1,405 ms in the hybrid. This
comparison includes data layout, implementation choices and calls across
the language boundary. It cannot isolate compiler performance.

### Panning in the full editor

The [desktop results](../../README.md) use the same Tauri
frontend and native Metal canvas throughout. Build once per renderer with
`packages/render-core/scripts/blood-macos.sh`, then change the preview
setting at launch. Each configuration ran twice in reverse order across
the two rounds, using the embedded macOS driver on `modern-10k`.

| Build argument | `CRYSTAL_NATIVE_WHEEL` | Run 1 median | Run 2 median | Combined median |
| -------------- | ---------------------: | -----------: | -----------: | --------------: |
| `rust app`     |                    `0` |     33.62 ms |     33.66 ms |        33.62 ms |
| `blood app`    |                    `0` |     34.26 ms |     34.03 ms |        34.18 ms |
| `rust app`     |                    `1` |     31.61 ms |     31.47 ms |        31.54 ms |
| `blood app`    |                    `1` |     31.43 ms |     31.05 ms |        31.28 ms |

Each run replayed 360 pan inputs at each of 100%, 10% and 2% zoom.
During standard pans and the following 600 ms, 75% of presentations
reused an earlier image transformed to the current camera. That helps
explain why the rendering gap barely showed up in pan latency.

**Known issue with the optional preview.** We also replayed zoom in both
directions. Two brief zoom reversals appeared in one hybrid preview run.
WebKit delivered combined wheel deltas of +28 and −32. The editor clamps
each event to ±25, while AppKit had already applied the individual steps.
The final camera matched in every run. Both renderers share this input
path. The experiment leaves preview off by default.

## Run from the repository root

Use the workspace's normal macOS dependencies. The helper uses `$BLOOD` or
`blood` on PATH. If neither exists it downloads the pinned macOS arm64 release
and verifies the archive SHA-256 before unpacking it under Cargo's target directory.

```sh
runner=packages/render-core/scripts/blood-macos.sh
"$runner" rust probe
"$runner" blood probe
diff -qr packages/render-core/target/probe-{rust,blood}
```

The Metal probe runs the renderer on its native thread, reads back pixels and
exports, and includes the effect scenes. Use fresh output directories for each
comparison if the set of probe files changes.

## Compare pictures and timing separately

```sh
out="$(mktemp -d)"
for backend in rust blood; do
  BENCH_SCENE=real-file BENCH_CAPTURE_DIR="$out/$backend" BENCH_LOCKSTEP=1 \
    "$runner" "$backend" bench
done
diff -qr "$out/rust" "$out/blood"
```

The `real-file` fixture is a generated scene. Each replay records 268 frames
at 1600 × 1000. Lockstep advances the renderer clock by 0.125 ms per read to
make the scheduling budget repeatable. Omit `BENCH_LOCKSTEP` for real deadlines.
A partial frame can then contain a different number of completed tiles, even
on repeated runs of one binary. A lockstep match alone cannot establish
identical latency or visible behavior during interaction. The synthetic clock
does not synchronize GPU completion or background workers. Compare each
variant with a repeat of itself when captures differ.

```sh
"$runner" rust bench > "$out/rust.ndjson"
"$runner" blood bench > "$out/blood.ndjson"
```

With no scene filter, the existing benchmark runs all 11 fixtures. The helper
generates missing fixtures using the product's scene generator. Each frame's
`ms` measures wall time inside `RenderState::render` on an offscreen Metal
surface. Compare the same gesture and scene across several interleaved runs
on an idle machine. Check `ft` (1 means partial), `pending`, `painted`, and the
per-scene GPU memory report alongside the timings. These samples do not measure
input-to-display latency. Capture mode omits frame timing records.

To separate work cutoffs from wall time, replay a fixed budget without saving
PNGs. The `budget_clock` field is then `fixed`. The `ms` field still reports
real elapsed time. Check per-frame work counts before comparing these runs
and keep them separate from the real-deadline measurements.

```sh
for backend in rust blood; do
  BENCH_SCENE=real-file BENCH_LOCKSTEP=1 \
    "$runner" "$backend" bench > "$out/$backend-fixed.ndjson"
done
```

## Run the desktop app through the existing macOS harness

```sh
"$runner" blood app
CRYSTAL_PERF_SCENES=modern-100k CRYSTAL_PERF_STEPS=pan,zoom \
  CRYSTAL_PERF_SKIP=hover,click,drag,marquee,resize,copy,paste,delete,select-all,duplicate \
  CRYSTAL_PERF_OUT="$out/blood-app.json" \
  pnpm e2e:macos --no-build --profile embedded \
    --spec specs/editor/perf/canvas-perf.gate.e2e.ts
```

Use `"$runner" rust app` and a different report filename for the reference.
The two builds share the worktree's E2E bundle path. Run the harness with
`--no-build` after each build so it uses the intended variant. The camera-only
run skips unrelated actions explicitly because `CRYSTAL_PERF_STEPS` only
selects measurements. Check the per-scene JSON for confirmed presentations
and the `displayedInputP95Ms` interval. A missing interval is not zero latency.

## Full macOS client with AppKit wheel preview

The desktop product already draws into a native Metal layer. The transparent
Tauri view above it owns tools, panels, DOM hit testing and the canonical
editor state. The separate `native_editor` example is a partial UI prototype.
Exclude it from full-client performance comparisons.

Use `CRYSTAL_NATIVE_WHEEL=1 pnpm native:dev` for the opt-in preview. Leave the
variable unset for the standard path. A new trackpad stream first needs a
matching wheel receipt from the editor at the same pointer position. AppKit
can then offer precise pan and modifier-wheel zoom samples to the camera
presenter, including the zoom anchor in canvas coordinates. It forwards every
event to WebKit. Each editor receipt supplies an absolute camera and removes
the acknowledged native inputs. Any newer motions replay over that pose.
Ordinary phase-less mouse wheels still go through the editor. The embedded
driver calls the responder directly and synthesizes phase-less pixel events,
so it uses the same preview entry point through its own observation hook.

For a paired comparison, build the full desktop app once per renderer as
above. Keep the same executable for both input routes. Use a fresh output
directory on each pair because the E2E observer appends records.

```sh
pair="$(mktemp -d)"
for route in 0 1; do
  CRYSTAL_NATIVE_WHEEL="$route" CRYSTAL_CAMERA_METRICS="$pair/$route.csv" \
    CRYSTAL_E2E_BACKGROUND=0 CRYSTAL_PERF_REOPEN=1 \
    CRYSTAL_PERF_SCENES=modern-10k CRYSTAL_PERF_STEPS=pan,zoom \
    CRYSTAL_PERF_SKIP=hover,click,drag,marquee,resize,copy,paste,delete,select-all,duplicate \
    CRYSTAL_PERF_OUT="$pair/$route.json" \
    pnpm e2e:macos --no-build --profile embedded \
      --spec specs/editor/perf/canvas-perf.gate.e2e.ts
done
```

The embedded observer writes eight CSV fields per row. All times are in
milliseconds. Only the second column uses the same host clock across all
three stages. WebKit's event timestamp is rounded and converted separately.

| Stage  | Host time                   | Source time                    | Three values                   | Flag                   | Last field   |
| ------ | --------------------------- | ------------------------------ | ------------------------------ | ---------------------- | ------------ |
| input  | Before WebKit dispatch      | NSEvent timestamp              | DOM-sign dx, dy, zoom modifier | Native motion accepted | Dropped rows |
| editor | Receipt entered native code | DOM time mapped to host origin | Screen x, y, scale             | Matched raw input      | Dropped rows |
| metal  | Drawable presented          | Submission                     | Screen x, y, scale             | Reprojected            | Dropped rows |

Sort by display time. For a monotonic pan, match the visible positions to
cumulative wheel deltas using both axes. Report time to the first display
that reached or passed each input alongside coverage and any reversals.
Verify the final camera against the editor and reject incomplete captures.
The desktop's ordered input tickets alone cannot see every preview.
The app still loads and updates the complete editor in both runs. Comparing
the two routes measures the effect of overlapping work with WebKit, not a
standalone cost per web view or a hardware trackpad-to-photon latency.
