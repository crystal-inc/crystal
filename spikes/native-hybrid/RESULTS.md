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

| Condition | p50 | p99 |
|-----------|-----|-----|
| G1 under **off-main render-thread load** (`n` = RUNNING, default) | ___ | ___ |
| G1 **paused** baseline (`n` = PAUSED) | ___ | ___ |

**Cross-thread present path used:** ☐ REAL `nextDrawable` + `presentDrawable` from the render thread to the live `CAMetalLayer` (visible canvas animates)   ☐ OFFSCREEN-load fallback (visible canvas static; render thread loads GPU off-main without present)

> This build uses the **REAL cross-thread present** path: the render thread acquires the live layer's drawables and presents them, so the visible canvas animates while the load runs off-main. (The offscreen fallback was not needed.)

## Gate table (fill PASS/FAIL + measured values during the interactive run)

| Gate | What | Threshold | Measured | PASS/FAIL |
|------|------|-----------|----------|-----------|
| **G1** | native→JS→native input round-trip | p99 < 4 ms | p50 ___ / p99 ___ | ___ |
| **G2** | transparent overlay (Model 2) | no white-flash / flicker on resize/scroll (visual) | ___ | ___ |
| **G3** | IME (contenteditable) | CJK / dead-keys / accents / emoji compose correctly | ___ | ___ |
| **G4** | custom-protocol IPC delta loop | p99 < 2 ms, **0 drops @120 Hz** | p50 ___ / p99 ___ / drops ___ | ___ |
| **G5** | wasm gzip size (measured elsewhere) | ≤ 5 MB | 1.25 MB | **PASS ✓** |

### Verdict rule (spec §14.1)

The native-hybrid direction is **GO** iff:

- **Input model works** iff **G1 OR G2** is acceptable (Model 1 = forwarded native input; Model 2 = transparent overlay). At least one must pass.
- **G3 must pass** in **≥1 variant** (side-by-side and/or overlay).
- **G4 must pass** (p99 < 2 ms, zero drops).
- **G5** ≤ 5 MB (1.25 MB ✓ already).

**Verdict:** ___ (GO / NO-GO)

### Notes / observations (fill during run)

- G1: _________________________________________________
- G2 (flicker on resize, scroll, toggle): ______________
- G3 (which input methods tested, any compose glitches): ______________
- G4 (drop pattern, latency distribution shape): ______________

## Known limitations of this spike

- **iPad parity is UNMEASURED** — this is a macOS-only spike. WKWebView + Metal compositing on iPadOS is a separate risk, **open to phase 10**.
- G2's transparency is approximated at runtime by toggling webview bounds + injecting a `background: transparent` style change (wry's `with_transparent` is a build-time attr). The human judges whether the compositing is flicker-free; a production build would set transparency at construction for whichever model wins.
- The synthetic-input generator approximates the window's screen origin via winit's `outer_position()`; exact origin doesn't affect the latency math (it only needs moves to land over the canvas region).

## Real wry 0.55 API used

- `WebViewBuilder::new()` → `.with_bounds(wry::Rect { position: dpi::Position, size: dpi::Size })`, `.with_transparent(bool)`, `.with_html(&str)` (data-URLs unsupported → inline HTML), `.with_ipc_handler(Fn(http::Request<String>))`, `.with_custom_protocol(String, Fn(WebViewId, http::Request<Vec<u8>>) -> http::Response<Cow<[u8]>>)`, `.build_as_child(&window)`.
- `WebView::evaluate_script(&str)`, `WebView::set_bounds(Rect)`, `WebView::set_visible(bool)`.
- IPC from JS: `window.ipc.postMessage(String)` → the Rust ipc handler receives it as the request body.
- Custom protocol: JS `fetch('glz://ipc', {...})`; the Rust handler replies with permissive CORS (`Access-Control-Allow-Origin: *`, methods/headers, 204 on OPTIONS preflight).
