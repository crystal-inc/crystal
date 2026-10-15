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
  picker's structural path; unresolved → `CaptureRootNotFoundError`, never a body
  capture) → `extractPageLayers` → unfold scroll states (full-height page
  captures only) → embed source fonts. One `maxCaptureMs` deadline covers it all.
  Launching, navigating, screenshots and network policy stay with the host.
  `assertCapturePixelBudget` is exported so a host can refuse an over-budget
  viewport before it launches a browser.
- Everything that needs a browser driver goes through the `CaptureHost` port:
  `evaluate` (run a self-contained closure in the page), visual regions, loaded
  assets and stylesheets, font normalization and image size.
- In-page code (`captureDomSnapshot`, `src/in-page/*`, the closures in
  `src/pipeline/*`) is SELF-CONTAINED: hosts serialize it with `fn.toString()`;
  never add runtime imports inside it. `rootKey` names a `globalThis` slot holding
  the element to capture; rects are then relative to it. Subtrees marked
  `data-crystal-capture-ignore` are never captured.
- `createFontNormalizer(loaders)` turns loaded font bytes into renderer-ready
  TrueType/OpenType; `./fonts/node` and `./fonts/browser` load its wasm.
- `src/bridge/` is the WKWebView picker (and, until it is removed, the in-page
  capture), bundled to one IIFE (`pnpm --filter @repo/web-capture build:bundle`)
  that `apps/native` embeds.

Tests: `pnpm --filter @repo/web-capture test` (real Chromium via Playwright for
capture, served fixtures under `__tests__/fixtures/pages`, jsdom for the picker).
