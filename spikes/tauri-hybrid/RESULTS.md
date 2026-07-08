# Spike tauri-hybrid — Phase 0 GO/NO-GO results

Throwaway Tauri v2 spike validating the Tauri + native Metal architecture (spec:
`docs/superpowers/specs/2026-07-08-tauri-metal-migration-design.md`, Phase 0).
Builds on spike #0c (`spikes/native-hybrid`, bare wry — GO); this spike re-validates
the same mechanisms under the Tauri framework, on macOS AND iPadOS.

## How to run

```bash
cd spikes/tauri-hybrid/src-tauri
cargo tauri dev                    # macOS
cargo tauri ios dev '<simulator>'  # iPadOS simulator
cargo tauri ios dev --open         # real device via Xcode (team signing)
```

The page auto-runs G4 (~2 s after load) and prints all harness results to the dev
process stdout as `[harness] …` lines. G1 = button + mouse/finger over the canvas;
G3 = the contenteditable IME box.

## Gate table

| Gate | What | Threshold | macOS | iPadOS | PASS/FAIL |
|------|------|-----------|-------|--------|-----------|
| G1 | pointer→invoke→reply RTT under render load | p99 < 4 ms | user sign-off (qualitative; mover tracks pointer; numbers not captured) | simulator only | **PASS (qualitative)** |
| G2 | transparent webview over animating CAMetalLayer | no flicker (visual) | PASS — screenshots + user live judgment; known WKWebView live-resize white bar (cosmetic, same as #0c) | PASS on simulator (screenshot: scene fills hole below 48 px top bar) | **PASS** |
| G3 | IME in webview (dead-keys/PL/CJK/emoji) | composes correctly | user sign-off | deferred to device leg | **PASS (macOS)** |
| G4 | 4 KiB binary invoke @ rAF + batch-averaged RTT | p99 < 2 ms, 0 loss | **invoke batch mean 0.361 ms** (min 0.340, max 0.450); **custom protocol 0.273 ms**; rAF loop errors=0, n=600 | simulator informational: p50 1.0 ms, errors=0 | **PASS (5–7× headroom)** |
| G5 | iPad parity on REAL hardware | G1–G4 on device | — | **DEFERRED** (see verdict) | **DEFERRED** |

## Verdict

**GO** — issued by the user on the evidence above. The compositing model (transparent
WKWebView over a CAMetalLayer, render off-main), the binary IPC transport, and the
per-platform geometry are all validated under Tauri on macOS, and the compositing +
IPC legs are validated on the iPadOS **simulator**. The instrumented real-iPad leg
(G5) was NOT run in Phase 0; it is folded into the **Phase 4 (iPadOS) entry gate** —
Phase 4 must start by re-running G1/G2/G3/G4 on a physical iPad before building on it.

## Measured facts Phases 1–2 must consume

- **IPC transport**: Tauri raw `invoke` (Uint8Array body → `InvokeBody::Raw`) works and
  measures **0.361 ms** batch-mean RTT for 4 KiB; the custom-protocol transport
  (`glz://localhost/ipc` on macOS — that URL form, not `http://glz.localhost`) is ~25%
  faster at **0.273 ms**. Both clear the gate; pick either in Phase 2 (protocol wins on
  throughput, invoke wins on typed ergonomics).
- **JS clock trap**: WKWebView clamps `performance.now()` to 1 ms — a naive per-call
  harness reads "p99 5–6 ms" that is pure quantization. Any latency measurement in the
  webview MUST batch-average (N sequential awaited calls / N) or timestamp natively.
- **Layer-frame orientation**: macOS content-view root layer is bottom-left origin →
  `y_layer = parent_h − y_css − h` (FLIP), verified with a y>0 hole. iOS/UIKit is
  top-left → NO flip. Gated with `#[cfg(target_os = …)]` in `set_canvas_rect`.
- **Transparency chain**: macOS needs all three of window `transparent: true`,
  `macOSPrivateApi: true`, cargo feature `macos-private-api`. iOS additionally needs a
  forced `setOpaque(false)` + clear background **two levels deep** into the webview's
  subview tree.
- **Render thread**: same contract as #0c — own `MTLDevice`+queue+`DirectContext` on the
  thread (`DirectContext` is `!Send`), layer crosses via a `Send` newtype, render thread
  owns `setDrawableSize`, main thread only `setFrame`/`setContentsScale`.
- **skia-safe iOS prebuilts**: available for `aarch64-apple-ios` AND `-sim` (release tag
  0.97.2, metal-pdf-textlayout feature set) — no source builds needed.
- **Toolchain**: the pinned 1.96.0 toolchain needs its own iOS targets
  (`rustup +1.96.0 target add aarch64-apple-ios aarch64-apple-ios-sim`).
- **Simulator recipe**: with same-named simulators, `cargo tauri ios dev '<name>'`
  resolves to an arbitrary (possibly unbooted) device — boot the exact UUID it targets.

## Known limitations of this spike

- G1 was not numerically captured on macOS (user judged the harness qualitatively);
  the #0c bare-wry measurement (0.314 ms p50 under load) plus the G4 invoke numbers
  bound the same path — treated as sufficient for Phase 0.
- The `glz://` protocol probe does not bump `delta_count` (pure transport probe) and
  its iOS reachability was not verified — check in Phase 2 if the protocol transport
  is chosen.
- The render thread has no stop/teardown wiring (spike runs until process exit);
  Phase 1's `RenderHost` must own lifecycle properly.
- `debug_assert!(len > 0)` in `apply_deltas` compiles out in release — dev-profile
  measurements only.
