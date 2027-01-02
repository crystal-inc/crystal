---
name: "@repo/web-capture architecture"
description: "Architecture and API docs for @repo/web-capture"
globs: "packages/web-capture/**"
applyTo: "packages/web-capture/**"
paths:
  - "packages/web-capture/**"
---

# @repo/web-capture

The web capture shared by the server (Playwright) and the native app (a hidden
WKWebView). It prepares a loaded page, measures the rendered DOM and builds a
`WebImportLayerTree` with the page's own fonts embedded.

- `capturePage(host, options)` is the ONE capture step sequence: pixel budget →
  start from the top → prepare (fonts, images, stability, a full-height pass for
  lazy content, animations settled) → resolve an element root (`root.selector`, a CSS
  selector whose first match is the root; unresolved →
  `CaptureRootNotFoundError`, never a body capture) → observe local scroll components → decide which sticky
  stories get states → take those stories' scroll distance out of their tracks →
  `extractPageLayers` → give the tracks their distance back →
  capture local pinned scenes (full-height page captures only) → embed source
  fonts. One `maxCaptureMs` deadline covers it all.
- Observing a scroll component clicks its controls (dots, tabs, next/previous) to
  learn where each leads, and a control that changes the page outside its
  component fails the capture, so a probe never leaves the page in another
  state. `probeControls: false` clicks nothing: scrollers are captured by
  scrolling alone, without controls, and such a page captures. The app's own
  captures pass it, because the import reads no controls.
- A sticky story's scroll distance is time, not room, so the page is measured
  without it (`pipeline/collapse-scroll-tracks.ts`): its track is given its
  height less that distance, whatever the page made it of (a tall height, a
  min-height, an empty spacer or pseudo-element), and the browser lays out what
  follows again. A track with something painted in the band (content scrolling
  past the story, generated content, a control or frame, or the track's own
  background image; a plain background colour is room), a band anything
  outside the track paints into (a later sibling pulled up by a negative
  margin), an `absolute` box below the band that would not move up by exactly
  the distance (laid out against an ancestor or the page), a fixed owner, one
  pinned by its bottom edge (`top: auto`, so it sits below its band), a track
  that does not give up exactly the distance, or one that would resize the
  story's stage keeps it. The story then says how much of its distance is left
  (`activeEnd − start`, 0 when all of it went); its states are captured with the
  track restored, and the source page gets every style back. A collapsed story
  that ends without states (its owner not extracted as a frame, a state budget
  spent) gets its distance back in the extracted tree, as the browser lays it
  out with the track restored: what follows moves down and what holds or spans
  it grows, without capturing the page again. Only when that cannot be done
  exactly (a box spanning it paints an image or is turned, a fixed layer would
  move, the page would pass the cap) is the page measured again collapsing only
  the stories that kept theirs, and none if another one is lost.
  Launching, navigating, screenshots and network policy stay with the host.
  `assertCapturePixelBudget` is exported so a host can refuse an over-budget
  viewport before it launches a browser.
- `preparePageCapture(host, options)` is that sequence split at its seam:
  preparation (the top, then fonts, images, stability, the full-height pass,
  settled animations) is page-wide and runs once; the handle's
  `captureRoot(root)` then captures element after element from the prepared
  page, one at a time in call order, each under its own deadline and signal.
  A deadline or signal answers the caller at once, but the queue waits for the
  abandoned capture itself: the next root starts only after it has released its
  in-page state. A root cancelled while it waits rejects at once and never
  touches the page. `capturePage` with a `root` is exactly a preparation and one `captureRoot`
  under one deadline, so a prepared root captures what a fresh element capture
  of the same load would. What a long-lived handle cannot promise is that the
  page has not moved on: script that changes the DOM after preparation is
  captured as it stands.
- Native scrollers retain their measured content extent, nonzero/RTL initial
  offset, bounded observed controls, loop endpoints and local selected styles.
  Source scroll handlers are observed reversibly; they are never copied into
  the import. Sticky stories keep one owner and local alternatives captured
  from that owner alone. Conversion uses native editable component variants,
  with the definitions beside the page and one placed instance in its original
  slot, showing the first screen; the import creates no behavior, so the HTML
  preview shows the page as captured.
  Global navigation, cookie notices and neighboring sections are never repeated
  as scene content. Each copied local tree reserves unique transport keys in
  the capture session, preserves original identity and remaps every local reference.
  Every retained pinned alternative re-observes its mounted native scrollers;
  their controls belong to those scrollers rather than the containing story.
  Observation reports bounded coverage and rejects controls that mutate global
  navigation, outside-owner DOM or document geometry during the probe.
  Virtualized content and continuous motion use bounded local editable samples
  with explicit incomplete-transition diagnostics.
- A scoped extraction is told its viewport (`ExtractPageLayersDeps.viewport`)
  and uses `pruneViewport` for virtualized local content.
  The same `paintsInViewport` test runs before reading images or photographing
  unsupported paint. An offscreen frame still retains its visible descendants;
  its own background needs no raster unless its paint or effects reach the
  viewport. `__tests__/scroll-state-viewport.test.ts` pins viewport equality,
  retained descendants and overlapping shadows, and omitted background grabs.
  The base full-page extraction keeps its original behavior. Pruned images do
  not spend the asset budget or report unavailable-image warnings, and each
  additional local sample carries only the assets its kept nodes reference.
  Scoped native scroll owners are an explicit retention boundary: their complete
  descendants and referenced assets survive the outer viewport while the same
  aggregate budgets still apply. Scoped discovery enters open shadow trees and
  retains the global capture registry.
  A wholly offscreen text range skips per-glyph measurement only when no
  transform neutralization or ancestor filter can move its paint into view and
  it has no text shadow. Transformed/shadowed text and overflowing descendants
  retain the full path; real-engine tests compare the kept tree exactly.
  Planning happens before base raster isolation. A document with ordinary
  vertical flow needs no additional scene and finishes its scroll bookkeeping
  before photographing. Terminal cleanup restores nested scroll offsets and
  temporary state first, then settles the original document viewport so source
  scenes mounted by scroll handlers are restored as well.
- Explicit CSS background pixel dimensions/offsets map to native crop transforms,
  including nonuniform stretch. Unparsed, repeating or gapped layouts use a
  background-only raster with a diagnostic. CSS transparent gradient endpoints
  inherit their adjacent visible RGB for equivalent premultiplied fades in
  native straight-color gradients; interior/colored stops retain their data.
- Readiness waits consider both horizontal and vertical image visibility.
  A lazy carousel slide outside either axis must not block preparation or
  settling a scroll state: the browser may not load it until that slide is
  shown. The capture and server/WebView parity regressions cover this with
  real Chromium and WebKit.
- Fixed descendants paint under their nearest CSS stacking context. Ordinary
  DOM wrappers must not trap a fixed header behind later page content merely
  because every imported frame paints atomically. Real contexts (including
  opacity, transforms, isolation, containment and positioned z-index) still
  bound that ordering; an element capture is its own boundary. Chromium/WebKit
  regressions compare source hit testing with captured paint order. Ambiguous
  inline/static will-change hints and filled zero-end CSS opacity animations
  use bounded, isolated native paint probes, including under source CSP.
  Document sticky headers accept `overflow: clip` ancestors because clip does
  not create a scroll container. Viewport-fixed overlays may be narrow or
  bottom-anchored, and an ordinary overflow ancestor does not change their fixed
  containing block. Own identity transforms preserve that anchor; ancestor
  identity transforms still establish a containing block and remain guarded.
  Fixed bottom inset is retained for HTML preview viewport resize.
- A captured clip cuts what the browser cuts. `overflow` clips where it applies (not
  a plain inline, a table row, or a body whose overflow is the viewport's), also
  on a box that paints nothing itself, and only descendants whose containing-block
  chain passes the box. A frame clips both axes and everything inside it, so a clip
  changes only where it would cut something visible that CSS does not cut. A box it
  does not apply to then hangs from further out, unless it would cover what CSS
  paints above it. Otherwise the clip goes if it hides nothing else, or moves to a
  frame inside its box that holds the rest. A clip on one axis (`overflow-x: clip`)
  gets the same frame, as long as the content on the open axis. If none of these keeps
  the paint order of the whole page, or there are too many boxes to compare, the clip
  stays; a box that paints nothing itself then clips nothing, as it could hide all it
  holds. A picked element keeps the clip of its own box.
- Generated `::before`/`::after` styles are read before materializing any spans
  or suppressing the source pseudos. Changing the DOM between those reads can
  change selectors such as `:has(span)` and forces repeated style flushes.
  Computed declarations, including custom properties, are copied in one
  `cssText` write per generated element and the original DOM is restored.
- The layer contract retains source identity, same-document link targets and
  conservatively replayable fixed/sticky header geometry. The original-page
  extraction also samples bounded own-layer CSS hover/active/focus-visible
  combinations through the browser cascade, restoring temporary selectors and
  attributes in `finally`. Static ancestor/combinator selectors and escaped
  utility identifiers use native selector matching. Nested `&:hover`, `&:active`
  and `&:focus-visible` rules under one static selector-list parent keep that
  parent in the CSSOM, preserving native nesting specificity and conditional
  grouping. Deeper relative paths, dynamic ancestor states and functional
  selector groups remain diagnostics. Endpoints reflect the capture viewport; they do not
  reconstruct source media queries for a later viewport resize. Additional local scroll scenes do not repeat that
  sampling. Protected CSSOM uses bounded, loaded response bodies to reconstruct
  the complete author cascade in source order, including repeated adopted-sheet
  occurrences and cascade layers. URLs are rebased, source font geometry is
  checked, and original stylesheets are restored exactly. Missing bodies,
  unresolved imports, titled/alternate activation, complex selectors,
  unsupported state properties and exhausted budgets produce diagnostics
  instead of guessed behavior.
  Discovery scans at most 32,000 rules and prepares at most 2,000 state rules
  before sampling any endpoint. Static declaration bodies are serialized only
  when protected stylesheet reconstruction requires them. Within the existing
  500 ms limit, at most 128 endpoint combinations are measured; each element
  measures only its authored pseudo flags and derives all seven contract states
  from those results. Up to 128 diagnostic-only matches use separate slots and
  merge into a supported candidate when it is admitted. Budget diagnostics
  identify the phase, limit and counts.
  `@repo/workspace/web-import` creates no behavior entries from these records:
  an import keeps hover states, links and controls as plain layers. Capture does not execute
  or copy arbitrary source event handlers, form submissions or hidden UI states.
- A full extraction reads at most four image resources concurrently: the current
  resource plus three upcoming reads. Completed lookahead occupies a slot until
  consumed, bounding retained bodies by four host-capped resources. Asset ids,
  resource admission and warnings retain source order. A viewport extraction
  reads on demand after checking visibility. No resource answer is shared
  between scroll states; disposal prevents abandoned lookahead from starting
  fallback page fetches after extraction ends.
- Source fonts are normalized as instances, not requests. The normalizer
  reports the source face's axes (`NormalizedFont.sourceAxes`), and an instance
  is a function of the source, the family and the pinned axes
  (`planAxisPins`), so requests whose `opsz` clamps to one value share one
  normalization. A source's first request runs alone to learn its axes; the
  rest run concurrently, at most `MAX_CONCURRENT_FONT_JOBS` (4) at a time,
  while every decision (fallbacks, budgets (charged once per request, as
  before), warnings) is still made in the original order. crystal.design: 14
  normalizations become 6, with byte-identical embeds. The jobs stop when
  nothing wants them: when the font step outlives its budget, the capture's
  deadline or signal ends it, or the capture finishes with a job nobody
  consumed, no queued job starts and running ones see an aborted signal.
  Source font metadata is collected before raster isolation for each scene;
  embedding reads those measured records rather than accessing the restored
  page again. Readable live CSSOM is authoritative: its old loaded response
  must not append stale faces after script edits. Protected sheets still use
  loaded response bodies. Metadata is bounded to 10,000 faces across all scenes.
- A page's canvas takes the root element's background, or the body's when the root
  has none, so a body shorter than the page leaves no white band. A translucent
  body colour is painted once, by the body's own layer, over white.
- A host that cannot photograph the page says `capturesPixels: false`. The capture
  then drops an effect it cannot draw (a mask, a clip path, a skew, a filter
  other than a blur or a drop shadow) with a warning and keeps the element and everything in it editable, where another host
  would import the region as a picture. Text painted by its background takes that
  background's first colour, and a complex SVG is drawn from its own markup. It also
  reports what other hosts photograph or never carried: a gradient mixed in another
  colour space keeps its stops, a conic one becomes linear, and an outline, a dashed
  or dotted border and a text stroke arrive as strokes. A background image stands at
  the size and place CSS gives it, inside a border too; one that cannot be placed so,
  a repeated pattern among them, is left out with a warning rather than stretched.
- `openHtmlCaptureFrame(html, options)` (`./hosts/iframe`) is that host: HTML
  nobody vouches for, in an iframe with an opaque origin. The document's scripts,
  handlers, nested frames, redirects and policies are removed or refused by a nonce
  CSP; only the capture's closures run, sent over a private `MessagePort`. Relative
  references resolve to an address that answers nothing, never to the app, and no
  request says where it comes from. The page's own scrollbar takes no width. The
  caller disposes the frame, which rejects whatever is still pending.
- Everything that needs a browser driver goes through the `CaptureHost` port
  (`src/capture-host.ts`), whose contracts every host keeps:
  - `evaluate(fn, arg)` runs a self-contained closure in the page and awaits its
    JSON result.
  - `readLoadedAsset(url, kind)` answers response bytes as a data URL, or `null`
    when unavailable. It NEVER rejects and bounds its own work; the pipeline
    still guards it with `maxEvaluateMs`, so a host that breaks the contract
    costs one missing asset, not the capture.
  - `readStyleSheets()` answers `{ url, text }` bodies (including sheets whose
    CSSOM is cross-origin protected) with `url` the base their relative
    references resolve against. Both hosts select protected CSSOM occurrences
    before transporting response bodies; readable live CSSOM needs no fallback.
    Nested import URLs use the shared CSS tokenizer, including escaped names,
    comments and no-space string syntax. The server follows already-observed
    responses only; selection never starts requests or waits on unrelated CSS.
  - `normalizeFont(bytes, request, { signal, onLost })` turns font bytes into
    renderer-ready TrueType/OpenType (both hosts wrap `createFontNormalizer`).
    A font it cannot give is `null`, never a failed capture; `onLost` gets the
    reason, which the `EXTRACTOR_PARTIAL` warning of that family repeats.
    `signal` aborts once the capture no longer wants the answer; a host may stop
    the work then or ignore it.
  - `captureVisualRegion(request)` returns pixels for one region. The host
    isolates it with the shared `isolateVisualRegion` closure, grabs pixels in
    the `visualRegionClip` frame, and always runs `restoreVisualRegion` after,
    so the page looks the same before and after a region. A grab leaves the
    page's scroll where it found it: a host may scroll while grabbing, but puts
    the scroll back before it answers. Unclipping may discard a native ancestor's
    scroll offset: isolation reports the resulting movement, both hosts rebase
    only their pixel source, and restoration also restores ancestor offsets.
    A held (paused) animation of a transform the isolation neutralizes would
    keep its element on a compositor layer whose raster remembers the subpixel
    phase of what the layer showed before, so two grabs of one pose could
    differ; isolation takes that animation's transform keyframes off (its time
    and play state stay) and restoration puts them back. A CSS animation keeps
    the keyframes it had then: a later change of its `@keyframes` rule or of a
    variable in them no longer reaches it.
  - `createVisualRegionSession()` optionally opens one scoped raster transaction.
    Extraction opens it lazily, captures sequentially and disposes in `finally`
    before measuring another page state. Between grabs only one region stays
    isolated; the next switch restores it and isolates the next region in one
    in-page turn, reusing the transaction's original fixed viewport. This avoids a complete page
    paint and WebGL GPU readback between every small raster. Disposal restores
    styles and scroll, is idempotent, and prevents further captures. An explicit
    `dispose({ nextViewport })` hands off to a planned scene in the same task;
    failed extraction uses normal restoration. Snapshot animations retain
    their already settled pose during session screenshots. Hosts without
    this capability keep the standalone method's immediate restoration contract.
  - `newStateKey()` and `imageSize(dataUrl, maxPixels)` complete it.
- Three hosts implement the port, and `capturePage` is the only pipeline any
  runs:
  - the server (`apps/server`, Playwright Chromium, a CDP reader of the
    responses the page loaded) for **Import from web**;
  - the sandboxed iframe above, in the app itself, for imported HTML and Paper designs;
  - the native app's hidden capture session (an off-screen WKWebView on the
    capture profile) for the device agent's `browser` tool and **Import
    from web** on the device, through `createWebViewCaptureHost` (`./hosts/webview`). That host is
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
    scrolled to instead (instantly, whatever the page's `scroll-behavior`) and
    the scroll put back the same way before the grab answers. It reads an
    asset with the page's own fetch first and asks native only when that fails,
    and refuses an image whose header declares more pixels than the budget
    before decoding it.
    A standalone region grab costs two page round trips besides its snapshots:
    one reads the viewport and isolates the region, one restores it and the
    scroll. A scoped session restores styles at the next switch or disposal;
    each grab still puts scrolling back before answering.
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
  `fonts/decode-woff2.ts` is the only caller of wawoff2, whose answer is a view
  into memory the next font is decoded over: it decodes one font at a time and
  copies each out.

Tests: `pnpm --filter @repo/web-capture test` (real Chromium via Playwright for
capture, WebKit for the parity test, served fixtures under
`__tests__/fixtures/pages`).
