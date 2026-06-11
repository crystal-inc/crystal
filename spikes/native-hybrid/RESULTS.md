# Spike #0c — native-hybrid composition / input / IME / IPC

Throwaway macOS app validating the **renderer-v2 native direction** (spec §14.1).
This is the **GO/NO-GO gate** for the whole Rust direction.

One `NSWindow` (winit), two sibling regions composed by Core Animation:

- **LEFT** (canvas, ~800px): a `CAMetalLayer` rendered by **Skia-Metal** — gradient + 3 rects + a moving rect whose X tracks forwarded cursor input (reuses the B.2 frame).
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
| `r` | — | Print accumulated **G1 + G4** stats (p50/p99, drops) to stdout |
| `Esc` | — | Quit |
| (mouse) | **G1** | Any real cursor move over the canvas also forwards a seq to JS |
| (click box) | **G3** | Click the contenteditable box in the page, type CJK / dead-keys / accents / emoji |

**Workflow for a full run:** press `g`, wait ~10s, press `r` (G1 result). Press `i`, wait ~10s, press `r` (G4 result). Press `t` a few times and judge flicker (G2). Click the IME box and type (G3).

> G1's synthetic generator uses `CGEventPost`, which requires **Accessibility permission** for the running terminal/app the first time (System Settings → Privacy & Security → Accessibility). Real mouse movement over the canvas forwards seqs without that permission, so G1 can also be exercised by hand-waving the mouse over the canvas region, then pressing `r`.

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
