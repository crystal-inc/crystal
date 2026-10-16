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
    so the page looks the same before and after a region. A grab leaves the
    page's scroll where it found it: a host may scroll while grabbing, but puts
    the scroll back before it answers.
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
    regions. Native photographs only its viewport and never scrolls, so a tile
    out of view is brought under it by `shiftVisualRegion`, which composes an
    offset onto the region element's own `translate` (restored with the rest of
    its styles). A translate makes that element the containing block of its
    out-of-flow descendants and a stacking context, so the shift first checks
    that the region and every `absolute` / `fixed` descendant move by exactly
    the offset, and refuses when a `::before` / `::after` in the region is laid
    out against an ancestor or the viewport, when a negative `z-index` would be
    pulled above the region's background (the region not already stacking it),
    or when anything in the region has a `fixed` background. A refused region is
    scrolled to instead — instantly, whatever the page's `scroll-behavior` — and
    the scroll put back the same way before the grab answers. It reads an
    asset with the page's own fetch first and asks native only when that fails,
    and refuses an image whose header declares more pixels than the budget
    before decoding it.
  `__tests__/parity/server-vs-webview.test.ts` pins that the two agree: one
  fixture through a server-style Chromium host and through
  `createWebViewCaptureHost` driving WebKit must give the same text runs,
  embedded families, asset count, root size and text boxes within 2 px.
- In-page code (`captureDomSnapshot`, `src/in-page/*`, the closures in
  `src/pipeline/*`) is SELF-CONTAINED: hosts serialize it with `fn.toString()`;
  never add runtime imports inside it. `rootKey` names a `globalThis` slot holding
  the element to capture; rects are then relative to it. Subtrees marked
  `data-crystal-capture-ignore` are never captured.
- What the tree records is what the page paints:
  - A page capture's root is the page: its background, clipped to the captured
    height. An element capture's root IS the picked element, with its own radius,
    fills, strokes, effects and clip, so a rounded pill stays rounded and its shadow
    is not cut off. An element that paints no box of its own (`visibility: hidden`,
    `display: contents`) hangs its content from a root that paints and clips nothing.
    A picked element taller than the capture is cut at the captured height: a frame
    clips there, and one that cannot clip (an image, a raster region, an SVG) is held
    by a clipping frame of its own box, so its pixels are cut rather than squashed.
  - Corner radii are the used values: when the radii on a side sum past its length,
    all of them scale by one factor, as CSS does, so `rounded-full` arrives as half
    the short side rather than 33554400 (Chromium) or f32 max (WebKit).
  - Content the engine skips is skipped: everything in a closed `<details>` but its
    summary, and anything `checkVisibility()` reports hidden under a
    `content-visibility: hidden` ancestor.
  - Before measuring, a frozen animation of `transform` / `translate` / `rotate` /
    `scale` is committed to inline style and cancelled. Measurement and region grabs
    neutralize transforms with an inline `!important` identity, which WebKit applies
    to a paused animation only ~500 ms later; without the commit the box is measured
    at one pose and its pixels grabbed at another.
  - The tree cannot carry a synthesized bold, so a run keeps the weight it asked for
    in a real instance, and the capture warns `STYLE_UNSUPPORTED` when the browser
    fakes that bold: the page allows it (`font-synthesis-weight` is not `none`), asks
    for 600+, and the `@font-face` the browser matched (CSS Fonts 4 weight matching,
    `fonts/match-font-face.ts`) reaches no further than below 600. The warning names
    the matched face even when Crystal could only embed a fallback. A face declaring
    no weight reaches as far as its own `wght` axis on an engine whose host says
    `fontFaceAutoWeight: 'font-range'` (Chromium draws the real instance); without
    that declaration it counts as 400, as WebKit does.
- `createFontNormalizer(loaders)` turns loaded font bytes into renderer-ready
  TrueType/OpenType; `./fonts/node` and `./fonts/browser` load its wasm.
- `src/bridge/` is the WKWebView picker ONLY — selection, its overlay and the
  Insert · Copy pill. No capture runs in the visible page. It is bundled to one
  IIFE (`pnpm --filter @repo/web-capture build:bundle`) that `apps/native`
  embeds.

Tests: `pnpm --filter @repo/web-capture test` (real Chromium via Playwright for
capture, WebKit for the parity test, served fixtures under
`__tests__/fixtures/pages`, jsdom for the picker).
