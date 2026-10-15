---
name: "@repo/web-capture architecture"
description: "Architecture and API docs for @repo/web-capture"
globs: "packages/web-capture/**"
applyTo: "packages/web-capture/**"
---

# @repo/web-capture

The web capture shared by the server (Playwright) and the native app (a hidden
WKWebView). It prepares a loaded page, measures the rendered DOM and builds a
`WebImportLayerTree` with the page's own fonts embedded.

- `capturePage(host, options)` is the ONE capture step sequence: pixel budget →
  start from the top → prepare (fonts, images, stability, a full-height pass for
  lazy content, animations settled) → resolve an element root (`root.path`, the
  picker's structural path, plus `root.tag` when known; unresolved, or resolved to
  an element of another tag → `CaptureRootNotFoundError`, never a body capture) → `extractPageLayers` → unfold scroll states (full-height page
  captures only) → embed source fonts. One `maxCaptureMs` deadline covers it all.
  Launching, navigating, screenshots and network policy stay with the host.
  `assertCapturePixelBudget` is exported so a host can refuse an over-budget
  viewport before it launches a browser.
- Everything that needs a browser driver goes through the `CaptureHost` port
  (`src/capture-host.ts`), whose contracts every host keeps:
  - `evaluate(fn, arg)` runs a self-contained closure in the page and awaits its
    JSON result.
  - `readLoadedAsset(url, kind)` answers response bytes as a data URL, or `null`
    when unavailable. It NEVER rejects and bounds its own work; the pipeline
    still guards it with `maxEvaluateMs`, so a host that breaks the contract
    costs one missing asset, not the capture.
  - `readStyleSheets()` answers `{ url, text }` bodies — including sheets whose
    CSSOM is cross-origin protected — with `url` the base their relative
    references resolve against.
  - `normalizeFont(bytes, request)` turns font bytes into renderer-ready
    TrueType/OpenType (both hosts wrap `createFontNormalizer`).
  - `captureVisualRegion(request)` returns pixels for one region. The host
    isolates it with the shared `isolateVisualRegion` closure, grabs pixels in
    the `visualRegionClip` frame, and always runs `restoreVisualRegion` after —
    so the page looks the same before and after a region.
  - `newStateKey()` and `imageSize(dataUrl, maxPixels)` complete it.
- Two hosts implement the port, and `capturePage` is the only pipeline either
  runs:
  - the server (`apps/server`, Playwright Chromium, a CDP reader of the
    responses the page loaded) for **Import from web**;
  - the native app's hidden capture session (an off-screen WKWebView on the
    browser's profile) for **Insert** and **Copy** in the built-in browser,
    through `createWebViewCaptureHost` (`./hosts/webview`). That host is
    transport-agnostic: the app injects its Tauri `invoke` for the session's
    commands and the capture's `limits`, and a `RegionRaster` composes tiled
    regions. It reads an asset with the page's own fetch first and asks
    native only when that fails, and refuses an image whose header declares
    more pixels than the budget before decoding it.
  `__tests__/parity/server-vs-webview.test.ts` pins that the two agree: one
  fixture through a server-style Chromium host and through
  `createWebViewCaptureHost` driving WebKit must give the same text runs,
  embedded families, asset count, root size and text boxes within 2 px.
- In-page code (`captureDomSnapshot`, `src/in-page/*`, the closures in
  `src/pipeline/*`) is SELF-CONTAINED: hosts serialize it with `fn.toString()`;
  never add runtime imports inside it. `rootKey` names a `globalThis` slot holding
  the element to capture; rects are then relative to it. Subtrees marked
  `data-crystal-capture-ignore` are never captured.
- `createFontNormalizer(loaders)` turns loaded font bytes into renderer-ready
  TrueType/OpenType; `./fonts/node` and `./fonts/browser` load its wasm.
- `src/bridge/` is the WKWebView picker ONLY — selection, its overlay and the
  Insert · Copy pill. No capture runs in the visible page. It is bundled to one
  IIFE (`pnpm --filter @repo/web-capture build:bundle`) that `apps/native`
  embeds.

Tests: `pnpm --filter @repo/web-capture test` (real Chromium via Playwright for
capture, WebKit for the parity test, served fixtures under
`__tests__/fixtures/pages`, jsdom for the picker).
