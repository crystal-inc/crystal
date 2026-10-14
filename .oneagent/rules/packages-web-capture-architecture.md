---
name: "@repo/web-capture architecture"
description: "Architecture and API docs for @repo/web-capture"
globs: "packages/web-capture/**"
applyTo: "packages/web-capture/**"
---

# @repo/web-capture

The in-page web capture shared by the server (Playwright) and the native built-in
browser (WKWebView). It measures the rendered DOM and builds a `WebImportLayerTree`.

- `captureDomSnapshot(options)` is SELF-CONTAINED: hosts may serialize it with
  `fn.toString()`; never add runtime imports inside it. `rootKey` names a
  `globalThis` slot holding the element to capture; rects are then relative to it.
  Subtrees marked `data-crystal-capture-ignore` are never captured.
- `extractPageLayers(host, deps)` builds the tree. Everything that needs a browser
  driver goes through the `CaptureHost` port (snapshot, release, assets, visual
  regions, SVG rasterization, image size).
- `src/bridge/` is the WKWebView host + picker, bundled to one IIFE
  (`pnpm --filter @repo/web-capture build:bundle`) that `apps/native` embeds.

Tests: `pnpm --filter @repo/web-capture test` (real Chromium via Playwright for
capture, jsdom for the picker).
