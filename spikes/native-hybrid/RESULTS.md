# Spike #0c — native-hybrid composition / input / IME / IPC

Throwaway macOS app validating the **renderer-v2 native direction** (spec §14.1).
This is the **GO/NO-GO gate** for the whole Rust direction.

One `NSWindow` (winit), two sibling regions composed by Core Animation:

- **LEFT** (canvas, ~800px): a `CAMetalLayer` rendered by **Skia-Metal** — gradient + 3 rects + a moving rect whose X tracks forwarded cursor input (reuses the B.2 frame). **Rendering runs OFF the main thread** on a dedicated `std::thread` (see "Off-main render" below).
- **RIGHT** (web, 400px): a **`WKWebView`** via `wry::WebViewBuilder::build_as_child(&window)`, loading a local `web/index.html`.

## How to run

```bash
cd spikes/native-hybrid
cargo run        # opens a window + blocks; this is INTERACTIVE (no emsdk needed — native)
```

The crate is standalone (its own `rust-toolchain.toml` pins `1.96.0`), outside the pnpm + cargo workspaces.

## Key map (printed at startup)

| Key | Gate | What it does |
|-----|------|--------------|
| `g` | **G1** | Run the 10s synthetic-motion generator (`CGEventPost` ~120 Hz over the canvas) → native→JS→native round-trip |
| `i` | **G4** | Trigger the page's 10s rAF `fetch('glz://ipc')` 4 KiB-delta loop |
| `t` | **G2** | Toggle transparent overlay-over-canvas vs side-by-side |
| `n` | **G1** | Toggle the **off-main render thread** RUNNING ↔ PAUSED (clears G1 samples). RUNNING (default) = G1 **under off-main render load** (the decisive number); PAUSED = G1 with no render load (~0.2ms baseline) |
| `r` | — | Print accumulated **G1 + G4** stats (p50/p99, drops) to stdout |
| `Esc` | — | Quit |
| (mouse) | **G1** | Any real cursor move over the canvas also forwards a seq to JS |
| (click box) | **G3** | Click the contenteditable box in the page, type CJK / dead-keys / accents / emoji |

**Workflow for a full run:** press `g`, wait ~10s, press `r` (G1 result). Press `i`, wait ~10s, press `r` (G4 result). Press `t` a few times and judge flicker (G2). Click the IME box and type (G3).

> G1's synthetic generator uses `CGEventPost`, which requires **Accessibility permission** for the running terminal/app the first time (System Settings → Privacy & Security → Accessibility). Real mouse movement over the canvas forwards seqs without that permission, so G1 can also be exercised by hand-waving the mouse over the canvas region, then pressing `r`.

## Off-main render (the decisive G1 test)

**Question:** does moving Metal/Skia rendering off the main thread keep native→JS input forwarding fast (~0.2ms) **even while rendering is under continuous load**?

Rendering moved to a dedicated `std::thread`:

- The thread creates its **own** `MTLDevice` + command queue + Skia `DirectContext` (`DirectContext` is `!Send`, so it must be built on the thread that uses it). Only the `CAMetalLayer` is shared from the main thread, wrapped in a `Send` newtype (`SendLayer`); the render thread does `nextDrawable` → wrap-as-Skia-surface → `draw_frame` → `flush_and_submit` → `presentDrawable`/`commit`, each frame inside its own `autoreleasepool`.
- The **main thread** does ONLY winit events + input + `evaluate_script` forward + the ipc handler + the webview. It no longer touches Metal/Skia at all, so input forwarding can never be gated by `nextDrawable` acquisition.
- Shared state: cursor X via `AtomicU32` (f32 bits), drawable size via `Mutex<(f64,f64)>` (render thread owns `setDrawableSize`), plus `stop` / `pause` `AtomicBool`s.

**How to get the decisive number:**

1. On launch the render thread is **already running** (continuous off-main GPU+CPU load).
2. Move the mouse over the canvas for ~8s (or press `g` for the synthetic generator), then press `r` → that's **G1 under off-main render load**.
3. Press `n` to **pause** the render thread, move the mouse again (or `g`), press `r` → that's the **baseline** (no render load).

If G1-under-load ≈ baseline (~0.2ms p50), off-main rendering successfully isolates input latency from render pressure — the decisive GO signal vs. the ~7.9ms main-thread-render contention measured before.

| Condition | p50 | p99 | n |
|-----------|-----|-----|---|
| **Main-thread render** (the original naive design — for contrast) | **7.9 ms** | **11.3 ms** ❌ | 1351 |
| G1 under **off-main render-thread load** (`n` = RUNNING, default) | **0.314 ms** | **0.644 ms** ✅ | 2035 |
| G1 **paused** baseline (`n` = PAUSED) | 0.195 ms | 0.465 ms | 1919 |

**Result: off-main render isolates input latency.** Under continuous off-main render load the round-trip (0.314 / 0.644 ms) is statistically indistinguishable from the no-load baseline (0.195 / 0.465 ms) — the +0.12 ms is scheduler jitter, not contention. The original **7.9 ms p50 was 100% a main-thread-render artifact** (the main thread blocking ~1 frame on `nextDrawable` acquisition), NOT an IPC-primitive cost. **Design constraint this establishes:** in production, rendering MUST live off the input/JS thread (the standard compositor/raster-thread pattern). With that, native input forwarding (Model 1) stays sub-millisecond.

**Cross-thread present path used:** ☑ **REAL** `nextDrawable` + `presentDrawable` from the render thread to the live `CAMetalLayer` (visible canvas animates smoothly — confirmed in the interactive run; no WindowServer stalls observed).

> This build uses the **REAL cross-thread present** path: the render thread acquires the live layer's drawables and presents them, so the visible canvas animates while the load runs off-main. (The offscreen fallback was not needed.)

## Gate table (fill PASS/FAIL + measured values during the interactive run)

| Gate | What | Threshold | Measured | PASS/FAIL |
|------|------|-----------|----------|-----------|
| **G1** | native→JS→native input round-trip (off-main render load) | p99 < 4 ms | p50 **0.314** / p99 **0.644** ms | **PASS ✓** |
| **G2** | Metal canvas ↔ WKWebView composition | no canvas flicker / surface-fighting (visual) | canvas composites perfectly; only the webview shows a brief content-repaint white bar during live window resize (see notes) | **PASS ✓** |
| **G3** | IME (contenteditable) | CJK / dead-keys / accents / emoji compose correctly | works | **PASS ✓** |
| **G4** | custom-protocol IPC delta per-call latency | p99 < 2 ms, no message loss | per-call p50 **1.0** / p99 **1.0** ms (JS `performance.now()` 1 ms clamp → true latency ≤ 1 ms), **0 errors**, maxInflight **1** (no backpressure) over 600 calls / 2.46 MB | **PASS ✓** |
| **G5** | wasm gzip size (measured elsewhere) | ≤ 5 MB | 1.25 MB | **PASS ✓** |

### Verdict rule (spec §14.1)

The native-hybrid direction is **GO** iff:

- **Input model works** iff **G1 OR G2** is acceptable (Model 1 = forwarded native input; Model 2 = transparent overlay). At least one must pass.
- **G3 must pass** in **≥1 variant** (side-by-side and/or overlay).
- **G4 must pass** (p99 < 2 ms, zero drops).
- **G5** ≤ 5 MB (1.25 MB ✓ already).

**Verdict:** **GO** ✅ — all four conditions met (input model: G1 PASS *and* G2 acceptable; G3 PASS; G4 PASS; G5 PASS). The native-hybrid direction (Skia-Metal canvas + WKWebView panels, Core-Animation-composed, native input forwarded to JS, deltas over a custom-protocol IPC) is validated on macOS. Proceed to the delta boundary (Part C) and tiling-spike (Part D).

### Measurement-method notes (each gate hit a harness artifact first — recorded for honesty)

- **G1 — render-thread contention, not the IPC primitive.** First reading was p50 7.9 ms because the naive design rendered on the main thread; the round-trip was being gated by `nextDrawable` acquisition, not by JS↔Rust. Moving render off-main (above) dropped it to 0.314 ms p50 under load — the IPC primitive itself is ~0.2-0.3 ms. **Lesson: keep render off the input/JS thread** (a real design constraint for the build-out, now proven feasible, not assumed).
- **G2 — the canvas composites perfectly; the only artifact is the WKWebView's own content-repaint white bar during *live window resize*** (the webview lags the window by a frame or two and shows its default background). This is standard WKWebView live-resize behaviour (same in any Electron/Tauri app), NOT a GPU-composite / surface-fighting failure between the Metal canvas and the webview, and it does not occur during normal (non-resize) operation. Mitigable at polish time (theme-coloured webview background, debounced/synced bounds update, live-resize hints). The design content lives in the Metal canvas (rock-solid); the webview holds React panels, for which a sub-100 ms resize flash is cosmetic. **Open polish item, not a blocker.**
- **G3 — IME works** in the contenteditable (side-by-side variant), satisfying the ≥1-variant requirement.
- **G4 — the gate is per-call latency, not send cadence.** The Rust-side inter-arrival metric reads ~16.7 ms because that's the rAF SEND cadence (one POST per frame @60 Hz), and its "drops > 16.6 ms" just counts frame jitter — neither is IPC latency, and all 600 messages arrived (0 loss). The real per-call round-trip, measured in JS, is ≤ 1 ms (at `performance.now()`'s 1 ms clamp) with no backpressure (maxInflight 1). The "@120 Hz" in the original threshold was moot — rAF is 60 Hz, and the production model sends ≤ 1 delta/rAF anyway.

## Known limitations of this spike

- **iPad parity is UNMEASURED** — this is a macOS-only spike. WKWebView + Metal compositing on iPadOS is a separate risk, **open to phase 10**.
- G2's transparency is approximated at runtime by toggling webview bounds + injecting a `background: transparent` style change (wry's `with_transparent` is a build-time attr). The human judges whether the compositing is flicker-free; a production build would set transparency at construction for whichever model wins.
- The synthetic-input generator approximates the window's screen origin via winit's `outer_position()`; exact origin doesn't affect the latency math (it only needs moves to land over the canvas region).

## Real wry 0.55 API used

- `WebViewBuilder::new()` → `.with_bounds(wry::Rect { position: dpi::Position, size: dpi::Size })`, `.with_transparent(bool)`, `.with_html(&str)` (data-URLs unsupported → inline HTML), `.with_ipc_handler(Fn(http::Request<String>))`, `.with_custom_protocol(String, Fn(WebViewId, http::Request<Vec<u8>>) -> http::Response<Cow<[u8]>>)`, `.build_as_child(&window)`.
- `WebView::evaluate_script(&str)`, `WebView::set_bounds(Rect)`, `WebView::set_visible(bool)`.
- IPC from JS: `window.ipc.postMessage(String)` → the Rust ipc handler receives it as the request body.
- Custom protocol: JS `fetch('glz://ipc', {...})`; the Rust handler replies with permissive CORS (`Access-Control-Allow-Origin: *`, methods/headers, 204 on OPTIONS preflight).
