---
name: "@repo/renderer architecture"
description: "Architecture and API docs for @repo/renderer"
globs: "packages/renderer/**"
applyTo: "packages/renderer/**"
---

# @repo/renderer

PixiJS rendering engine for the design tool. Plugin-based, dependency-inverted — the renderer never imports stores, frameworks, or the document layer. Everything it needs arrives through two injected providers.

**Dependencies:** `@repo/engine` (domain types, geometry, snapping), `@repo/paint` (colors), `pixi.js`.

## Dependency inversion

```
apps/web (Zustand stores + WorkspaceDoc)
    └── core/engine/stateProvider.ts     ← implements CanvasStateProvider
    └── core/engine/presenceProvider.ts  ← implements PresenceProvider
            └── @repo/renderer
                    └── @repo/engine
```

Two interfaces consumers must implement:

- **`CanvasStateProvider`** — read/write access to the scene, selection, viewport, theme, active tool, editing state, variable store, canvas background. Plus `commit(label, fn)` for labeled write batches.
- **`PresenceProvider`** — ephemeral per-user gesture overlays (drag, resize, rotate, corner-radius). Read + write local presence, subscribe to remote presences (multiplayer-ready).

The renderer reads both on every frame via the `DirtyTracker` poll loop.

## Folder layout

```
src/
├── CanvasEngine.ts             — top-level orchestrator (PixiJS Application + layer registries + rAF loop)
├── core/                       — engine plugin contract + shared infrastructure
│   ├── EnginePlugin.ts         — EngineContext + base EnginePlugin interface
│   ├── DirtyTracker.ts         — per-frame state diffing → DirtyFlags
│   ├── PresenceProvider.ts     — gesture presence interface + types
│   ├── effectiveTransform.ts   — merge presence overrides with committed transforms
│   └── KeyboardEmitter.ts      — shared keyboard event bus
├── systems/                    — per-frame derived-state maintenance
│   ├── SystemLayer.ts          — registry of systems (register/init/update/destroy)
│   ├── ViewportManager.ts
│   ├── CursorManager.ts
│   ├── ComponentSetResizer.ts
│   └── AutoLayoutSystem.ts
├── interactions/               — input routing
│   ├── InteractionLayer.ts     — priority-based handler dispatch
│   ├── CanvasInteraction.ts    — gesture interface (world-space coords)
│   ├── EyedropperHandler.ts
│   ├── handlers/               — top-level InputHandlers (navigation, selection, creation, keyboard, clipboard)
│   ├── gestures/               — world-space gestures (drag, transform, corner-radius, marquee, path-edit, creation)
│   └── helpers/                — DragTracker and gesture-local utilities
├── rendering/                  — renderers (produce PixiJS display objects)
│   ├── RenderingLayer.ts
│   ├── NodeSyncRenderer.ts     — mirrors scene graph → shapes
│   ├── SelectionRenderer.ts
│   ├── ContainerLabelRenderer.ts — screen-space horizontal labels above frame/section/component-set bounds (selection-aware color, hover dim, ellipsis truncation, collision avoidance)
│   ├── BackgroundRenderer.ts
│   ├── CornerRadiusRenderer.ts
│   ├── MarqueeRenderer.ts
│   ├── InstanceRenderer.ts     — texture-snapshot instance rendering
│   ├── SnapRenderer.ts
│   ├── PathEditRenderer.ts
│   ├── PenPreviewRenderer.ts, PencilPreviewRenderer.ts
│   ├── TextEditOverlayRenderer.ts  — in-canvas caret + selection overlay during text editing
│   ├── textOverlay/                — drawCaret, drawSelection, snapshotLookup (overlay helpers)
│   ├── GradientPatternCache.ts
│   └── helpers/                — SizeLabel and draw helpers
├── shapes/                     — per-node-type display object builders
│   ├── BaseShape.ts            — template-method base (applyTransform, drawFills, drawStrokes, effects)
│   ├── RectShape.ts, EllipseShape.ts, FrameShape.ts,
│   ├── LineShape.ts, ArrowShape.ts, ImageShape.ts, PathShape.ts, SliceShape.ts
│   ├── SectionShape.ts         — plain rect + container label; no clip mask, honors stroke inset
│   ├── ShapeFactory.ts         — nodeType → constructor registry
│   ├── applyEffects.ts, helpers.ts
│   └── text/                   — text subsystem (layout + harfbuzz cmap/outlines + static + dynamic MSDF atlas + BitmapText per run)
│       ├── layout.ts, layoutInternals/, wrap.ts, truncate.ts, align.ts,
│       │                         verticalAlign.ts, measure.ts, listRendering.ts
│       ├── caretPosition.ts, selectionRects.ts, hitTest.ts, fontString.ts,
│       │                         graphemeBoundaries.ts, logicalToPhysical.ts, types.ts
│       ├── keys.ts             — single source of truth for MSDF BitmapFont family + PixiJS Cache key strings
│       │                         (msdfBitmapFontFamily / msdfBitmapCacheKey / parseMsdfBitmapFontFamily — provable round-trip)
│       ├── harfbuzzjs/         — harfbuzzjs loader + font registry (LRU) + cmap lookup (shapeCodepointsToGlyphs, coverageCheck)
│       ├── msdf/               — runtime MSDF font registry (in-memory) + static-atlas loader (registerStaticMsdfAtlas) +
│       │                         per-run BitmapText builder + stroke graphics
│       ├── sdf/                — dynamic SDF subsystem: worker (msdfgen-wasm bake + harfbuzzjs outline extraction),
│       │                         worker host + N-worker pool (font-affinity), font builder, atlas page allocator,
│       │                         doc-scan extractor, re-bake observer, LRU BitmapFont store, active-font-cap heuristic
│       └── render/             — TextShape (dispatches each LayoutRun to PIXI.BitmapText) + overlay/stroke placement
│
│       Doc scanners (scanDocCodepoints / scanDocFonts / fontTupleKey) are consumed FROM @repo/engine/nodes —
│       pure doc-model walkers, not renderer-owned (they moved to the engine alongside the text schema).
├── traits/                     — reusable shape mixins
│   ├── ClipRegion.ts           — child container + mask for clipContent frames
│   ├── ImageLoader.ts          — async texture loading
│   └── DashedBorder.ts
├── shortcuts/                  — declarative keyboard shortcuts
├── config.ts                   — canvas constants (SELECTION_HANDLE_SIZE, MIN_SCALE, …)
└── types.ts                    — CanvasStateProvider, DirtyFlags, shape traits
```

## Orchestration

`CanvasEngine` (in `src/CanvasEngine.ts`) is a thin orchestrator:

1. Creates a PixiJS `Application` with three `Container` layers: **background** (dot grid, bg color), **content** (scene nodes, affected by viewport transform), **ui** (selection handles, labels, snap guides — screen-space).
2. Builds an `EngineContext` with references to those layers, the state provider, the presence provider, and the `DirtyTracker`.
3. Calls `initAll()` on `systems`, `interactions`, `rendering` layers in order.
4. Runs a rAF loop: `dirtyTracker.poll()` → `flush()` → `systems.update(dirty)` → `rendering.render(dirty)` → `rendering.tick(deltaMs)`.
5. Routes pointer events to `InteractionLayer`.

`EnginePlugin` carries an optional `tick(deltaMs)` hook for renderers that need a continuous timer independent of state changes (currently used by the caret blink animation in `TextEditOverlayRenderer`). The hook fires after `render(dirty)` from the rAF loop with milliseconds since the previous tick — `0` on the very first frame.

```ts
const engine = new CanvasEngine();
engine.systems.register(new ViewportManager());
engine.rendering.register(new NodeSyncRenderer(shapeFactory));
engine.interactions.register(new NavigationHandler());
await engine.init(containerDiv, stateProvider, presenceProvider);
// ...
engine.destroy();
```

## EngineContext

Every plugin receives this on `init()`:

```ts
interface EngineContext {
  app: Application;
  canvas: HTMLCanvasElement;
  layers: { background: Container; content: Container; ui: Container };
  state: CanvasStateProvider;
  presence: PresenceProvider;
  keyboard: KeyboardEmitter;
  dirtyTracker: {
    flush(): DirtyFlags;
    markAll(): void;
    markNode(id: string): void;
  };
  getPlugin<T>(name: string): T | undefined;       // cross-plugin lookup by name
  requestRender: () => void;                       // ask CanvasEngine to schedule a stage render
  textEditing: TextEditingShim | null;             // forwards enter/exitEditing to state layer; PM overlay handles the rest
  worldTransformCache: WorldTransformCache;        // shared per-frame transform cache
}
```

## DirtyTracker

Polls state + presence each frame, diffs against a snapshot, emits a compact `DirtyFlags`:

```ts
interface DirtyFlags {
  isEmpty: boolean;
  nodes: Set<string>;           // dirty node ids; '__all__' = full sync
  viewport: boolean;
  selection: boolean;
  background: boolean;
  cursor: boolean;
  editing: boolean;
  variables: boolean;
  presence: boolean;
}
```

Page switch (new `SceneGraph` reference) triggers `__all__`. Per-node changes populate `nodes` precisely via `graph.getRecentChangedNodeIds()`. Renderers gate their work with `shouldUpdate(dirty)` and skip when their inputs are unchanged.

## Presence (gesture preview)

Transform gestures — `NodeDragInteraction`, `TransformInteraction`, `CornerRadiusInteraction` — DO NOT write to the scene graph during the drag. They write to `presence` every frame:

```ts
ctx.presence.setLocalPresence({
  gestureId,
  kind: 'drag' | 'resize' | 'rotate' | 'scale' | 'corner-radius',
  nodeIds: [...],
  overrides: new Map([[id, { x, y, width, height, rotation, cornerRadius }]]),
});
```

`NodeSyncRenderer`, `SelectionRenderer`, `CornerRadiusRenderer` merge overrides with committed transforms via `effectiveTransform.ts` helpers (`getEffectiveWorldTransform`, `getEffectiveLocalSize`). On `pointerup` the gesture commits once:

```ts
ctx.state.commit('Move', () => {
  for (const id of selectedIds) {
    ctx.state.graph.updateComponent(id, 'transform', { x: finalX, y: finalY });
  }
});
ctx.presence.setLocalPresence(null);
```

This produces exactly one undo stack entry per gesture and keeps the architecture ready for multiplayer `y-protocols/awareness` sync (remote peers' `getRemotePresences()` map renders as ghost previews).

**Override coordinates are LOCAL (parent-relative), not world.** Drag keeps each node under its original parent until commit, so local-space overrides are correct.

## Handlers vs gestures

- **Handlers** (`interactions/handlers/`) receive raw `(PointerEvent, HTMLCanvasElement)`. Priority-sorted, the first matching one wins.
- **Gestures** (`interactions/gestures/`) receive `(PointerEvent, worldPoint, canvasRect)`.
- `SelectionHandler` bridges them: converts screen coords to world, then tries gestures in order: `CornerRadius → Transform → NodeDrag → Marquee`.

Gesture lifecycle: `pointerdown` caches start state → `pointermove` writes presence → `pointerup` commits + clears presence → `pointercancel` clears presence without commit.

## Per-type behavior (read from `@repo/engine/nodes`)

Renderer plugins never branch on `node.type` directly. Per-type knobs come from the engine's `typeConfig` accessors:

```ts
import {
  getHitTestConfig,        // outlineOnly → slice/component-set dashed outline interaction
  getParentingConfig,      // acceptsChildren → drop-target detection; used by findDropTargetContainer
  getGeometryConfig,       // primitive → drawShadowShape switch, sub-path conversion
  getAutoLayoutConfig,     // participates → AutoLayoutSystem skips
  getCreationConfigByType, // mode → CreationHandler dispatches drag / point-to-point / click
  getEditingConfig,        // textEditable → SelectionHandler double-click enters text editing
  isInertContainer,        // snap targets, hit testing, drop-target detection exclude
} from '@repo/engine/nodes';
```

After any placement action (draw, drag-end, paste, duplicate, layer-drop) the renderer calls `maybeAbsorbAfterPlace(graph, nodeId)` from `@repo/engine/operations` so sections automatically capture overlapping siblings without placement-site logic needing to know about section semantics.

When you need new per-type behavior, add a field to `NodeTypeConfig` in the engine and read it through the matching accessor. Don't add a `switch (node.type)` here.

## Shapes (template-method pattern)

```ts
abstract class BaseShape {
  container: Container;

  init()        // applyTransform → onCreate → applyEffects
  update(node)  // applyTransform → onUpdate → applyEffects
  destroy()

  protected redraw()         // graphics.clear → drawFills → drawStrokes
  protected drawFills()      // iterate fills → drawShape(g) per fill
  protected drawStrokes()    // iterate strokes → drawShape(g, inset) per stroke
  protected abstract drawShape(g: Graphics, inset?: number): void;
}
```

Subclasses only implement geometry (`drawShape`). Transforms, fills, strokes, and effects are handled by the base. Registered in `ShapeFactory`:

```ts
const factory = new ShapeFactory();
factory.register('rect', RectShape);
factory.register('frame', FrameShape);
// ...
```

Traits (`ClipRegion`, `ImageLoader`, `DashedBorder`) are mixins shapes opt into.

## Components & instances rendering

`NodeSyncRenderer` handles regular nodes. `InstanceRenderer` runs after it and handles `instance` nodes separately:

1. For each instance, find the active variant's shape.
2. Generate a GPU texture via `renderer.generateTexture(container)`.
3. Create a `Sprite(texture)` inside the instance's container.
4. Cache textures per variant — multiple instances of the same variant share one.
5. Regenerate only when the variant (or its descendants) appears in `DirtyFlags`.

ComponentSets are inert containers (skipped by hit testing and snap targets) but their variants are hittable. `DashedBorder` trait draws the component-set outline as a rectilinear union of variant rects.

## Outline-only types (slice)

`SliceShape` is a marker-only shape: no fills/strokes/effects, just a dashed rectangular outline. The interior is click-transparent — `hitTest` reads `getHitTestConfig(node).outlineOnly` and matches only points near the outline (tolerance `SLICE_OUTLINE_HIT_PX` in screen pixels, converted to world via `screenDistanceToWorld`). When the slice is already selected, the full bounds become hittable so the user can drag it from inside (`SelectionHandler` passes the selection into `hitTest` as the `fullHitIds` set). The dashed outline is rendered screen-stable: dash length is computed against the current viewport scale, with cubic-Bezier corner segments (KAPPA quarter-circle approximation) and short tangent tails to mask sub-pixel seams between dashes and curves.

## SectionShape

`SectionShape` (`shapes/SectionShape.ts`) renders a section node as a plain filled rect — no clip mask, because sections never clip their children (`clipContent` is always `false`). The section's stroke is drawn with proper inset handling. The container label above the bounding box is owned by `ContainerLabelRenderer` (see below), not by the shape itself.

## Container labels

Frame, section, and component-set nodes show a text label above their bounding box. Labels are owned by `ContainerLabelRenderer` (in the UI layer) — **not** by the shapes that render the node body. The renderer maintains a pool of one `Text` per eligible node, computes a screen-space anchor above the rotated top-left corner each frame, and applies:

- **Font size** read from `getDisplayConfig(node).containerLabelFontSizePx` — per-type override lives in the engine's `typeConfig`, so a future node type can pick its own size without touching the renderer.
- **Color** — `CONTAINER_LABEL_COLOR_LIGHT` / `CONTAINER_LABEL_COLOR_DARK` from `config.ts`, switched by the active theme; selected nodes use the theme's `selectionColor`; hovered (but unselected) nodes dim to `CONTAINER_LABEL_HOVER_ALPHA`.
- **Truncation** — ellipsis when the available width above the node falls below the rendered text width; nodes whose available width is below `CONTAINER_LABEL_MIN_WIDTH_PX` are hidden entirely.
- **Collision avoidance** — labels are placed largest-area first; any label whose bounding box overlaps a previously placed one is hidden.

`BaseShape.isViewportScaleDependent()` (still on the base class) is consulted by `NodeSyncRenderer` to know which shapes need a redraw when the viewport zoom changes — `SliceShape` opts in for its screen-stable dashed outline. The old per-shape `setLabelSelected` override is gone: label selection state is read from the selection store directly by `ContainerLabelRenderer`.

## Hit-testing and visual bounds

Hit-testing (`SelectionHandler` and `NodeDragInteraction` when picking the grabbed node) and marquee selection (`MarqueeInteraction`) use `getNodeVisualBounds` from `@repo/engine/geometry` instead of the raw transform bounds. `getNodeVisualBounds` extends world bounds by the node's stroke outset (`getNodeStrokeOutset`), so a node with a thick `outside` stroke is hittable across its full painted extent. Drop-target detection (`findDropTargetContainer`) still uses raw transform bounds — the dragged rectangle is the node's transform box, matching the snapping/alignment math.

## Text rendering (`shapes/text/`)

Text rendering is layout → MSDF dispatch → `PIXI.BitmapText` per run. Layout stays the authority for wrap/align/truncate/list-prefix; the render side reduces to one decision per run: route to PixiJS's native SDF text pipeline.

Two WASM dependencies underpin the runtime: **harfbuzzjs** (font table parsing + cmap codepoint→glyphID lookup + per-glyph outline extraction as SVG paths, which the stroke pipeline strokes) and **msdfgen-wasm** (per-glyph multi-channel SDF baker, vendored under the `msdfgen-wasm` package).

The atlas pipeline is **hybrid**: bundled Inter ships pre-baked **static** MSDF atlases (generated at build time by `apps/web/scripts/build-bundled-msdf-atlases.ts`) covering its whole **real-script** range (~1280 codepoints: Latin + Latin-Ext, Greek, Cyrillic, Vietnamese, punctuation, currency), so any human-script Inter text — Latin, Polish, Cyrillic, Greek, Vietnamese — paints on the first frame with no WASM cold-start and no per-subset fetch. Everything else — non-bundled families, and the ~1170 rare blocks of Inter (math/box-drawing/dingbats nobody types) — bakes **dynamically** through the msdfgen-wasm worker pool the first time it's needed. The worker pool is lazy: apps that only render real-script Inter never construct a worker or fetch the msdfgen WASM at all.

1. **Layout** — `layoutTextDoc(fragment, options)` in `shapes/text/layout.ts` is the entry point. It orchestrates the `layoutInternals/` modules (`collectParagraphs` → `computeListInfo` → `extractRuns`) and the result flows through `wrap.ts` → `align.ts` → `truncate.ts` → `verticalAlign.ts`. Output is a `LayoutResult` of lines + runs, each carrying `pmStart` / `pmEnd` so editor overlays can map PM positions to geometry without re-walking the doc.
2. **Per-run MSDF dispatch** — `render/textShape.ts` walks each line's runs. For every run, `hasMsdfFont(family, weight, italic)` is checked against `msdf/msdfFontRegistry.ts`. If present, `msdf/msdfRunRenderer.ts` (`buildBitmapTextForRun`) constructs a `PIXI.BitmapText` for the whole run; PixiJS's native SDF shader handles uniform binding, batching, and world transform. The text node's container collects one BitmapText per run plus an overlay container for decorations + list prefixes.
3. **Bundled Inter — static MSDF atlases (multi-page, real-script + real bold)** — Inter's whole real-script range (~1280 codepoints; charset committed at `apps/web/scripts/inter-real-scripts.charset.txt`) ships as pre-baked `.json` + multi-page `.png` atlas pairs at `apps/web/public/fonts/inter-msdf/inter-{regular,bold,italic,bold-italic}.{json, 0..N.png}` (~3-4 1024² pages per slot, ~12MB total / ~50MB GPU resident). Generated at build time by `apps/web/scripts/build-bundled-msdf-atlases.ts` (which shells out to `msdf-bmfont-xml`) at `MSDF_GLYPH_SIZE` (64) and `SDF_PXRANGE` (4) — the SAME size/range the runtime baker uses, so rare glyphs appended later match the static `info.size`. **Real bold**: msdf-bmfont-xml can't instantiate a variable axis, so the bold / bold-italic slots bake from fonttools-instanced wght=700 static TTFs (`InterVariable-Bold.ttf` / `InterVariable-BoldItalic.ttf`, committed) instead of shipping a visual-400 "bold". Apps/web's `bootstrapInterFromMsdf.ts` loads each pair (all pages, resolved from the JSON's `pages` array) via `registerStaticMsdfAtlas` at boot — placed in PixiJS Cache + the MSDF registry BEFORE the variable `InterVariable*.ttf` are handed to harfbuzzjs via `registerFont({ ..., bundled: true })`, so the SDF prewarm's `onFontRegistered` listener sees `hasMsdfFont === true` and skips the redundant cmap bake. Net: every real-script Inter glyph paints on first frame, every launch (browser-cached), no msdfgen-wasm cold-start, no fontsource fetch. The `bundled: true` flag also tells the subset-load observer to never fetch a remote subset for Inter (see below). Only the rare non-real-script blocks (and all Google Fonts) go through the dynamic baking path.
4. **Lazy worker pool** — the msdfgen-wasm worker pool is NOT spun up at boot. It initializes on the first dynamic bake — the first non-Inter glyph (or rare non-real-script Inter codepoint), or the first Google Font registration (apps/web wires this via a lazy host adapter that coalesces concurrent first-`generate` calls). Pool size is `hardwareConcurrency / 2` (floor 2, cap 4); each worker owns its own `WebAssembly.Memory` (no SharedArrayBuffer, so no COOP/COEP headers). Apps that only render real-script Inter pay zero worker/WASM cost.
5. **Dynamic MSDF baking** — non-bundled fonts register through `registerFont` from the font loader (per-subset, fetched from fontsource). Bundled Inter never takes this path for its subsets — its real-script range is static and its rare blocks append per-char (point 7). On registration the `sdf/` subsystem runs: `harfbuzzjs/fontRegistry` parses the font tables once and exposes cmap lookup via `shapeCodepointsToGlyphs`; `createDocSdfExtractor` (consuming `scanDocCodepoints` from `@repo/engine/nodes`) buckets used codepoints by covering subset typeface; the worker host / pool ships each typeface + glyph IDs to a Web Worker; the worker bakes each glyph's MSDF via `msdfgenHost` (msdfgen-wasm) AND extracts its outline as an SVG path via harfbuzzjs (the stroke pipeline reads those paths back); `sdfFontBuilder` packs the variable-rect glyph bitmaps into atlas pages via `atlasPageAllocator`; the resulting BitmapFont lands in `msdfFontRegistry` so the next `hasMsdfFont` check flips true.
6. **Worker internals** — within one worker, `generate` calls are **serialized** through a promise chain. This is mandatory: msdfgen holds ONE font module-globally (`loadFont` cycles it), so two interleaved bakes would clobber each other's loaded font. Each worker keeps a **1-entry font cache** keyed by `fontKey` (the SHA-256 hash of the TTF buffer); consecutive bakes of the same font reuse the loaded msdfgen + harfbuzzjs handles instead of re-parsing the TTF. `msdfgenHost.loadFont(bytes, charset)` preloads the full charset so the FreeType parse runs once per bake rather than once per glyph. The pool routes same-`fontKey` requests to the **same** worker (font affinity) so that cache lands, while distinct fonts fan out round-robin to preserve doc-open parallelism.
7. **Incremental atlas growth** — when a glyph appears in the document that wasn't in the current BitmapFont, `sdfReBakeObserver` (per-doc, subscribes to scene mutations) diffs the doc's codepoints against `font.chars` and routes the exact new-codepoint set through `tryAppendNewCodepoints` — which bakes ONLY the typed codepoints (≈1-3 per keystroke), not the full cmap (the previous design re-baked the whole ~2800-glyph Inter cmap per new char, a multi-second stall). `appendGlyphsToFont` grows the existing BitmapFont's atlas pages in place via the allocator; `notifyMsdfUpdated` re-fires the registration listeners so each TextShape's next `onUpdate` repaints off the extended `font.chars`. Bundled Inter's multi-page static atlas grows the same way the first time a rare non-real-script codepoint (math/symbol) appears in the doc (a seeded atlasState — with the allocator advanced past EVERY static page, not just page 0 — lets the append path open a fresh runtime page instead of clobbering the static glyphs). If the append overflows or hits a structural mismatch, the caller falls back to a full re-bake via `onFontRegistered`.
8. **FOUT-style loading window** — between `registerFont` firing and the worker finishing its bake (~100-500 ms), the dispatch's `hasMsdfFont` returns false for that run. TextShape produces no BitmapText for it that frame AND latches `hasMissingFontRuns`; the next `onUpdate` (fired by `markAll()` when the BitmapFont registers) forces a recompute that paints the run.
9. **Bundled-font specifics (Inter)** — two behaviors key off the `bundled: true` registry flag (`isBundledFont`). (a) The `subsetLoadObserver` skips bundled slots: typing a covered codepoint into Inter never fires a remote fontsource fetch + full-subset bake (the multi-second stall the static atlas eliminates), since the local TTF + static atlas already cover it. Intermediate Inter weights (300/500/…) aren't bundled, so they still fetch like any Google font. (b) Strokes never go through the SDF shader (PixiJS can't outline a BitmapText glyph) — they're a `PIXI.Graphics` tessellated from each glyph's HarfBuzz vector path. Dynamic fonts get those paths from the worker bake; bundled fonts have no bake, so `ensureBundledGlyphPaths` (render path) extracts each stroked glyph's outline straight from the registered HarfBuzz face on first stroke — applying the slot's `wght` axis so a bold stroke traces the 700 contour. This decouples outline availability from the MSDF bake, so strokes work on all real-script Inter (including Basic Latin, where the static-only atlas previously left them blank).

`shapes/text/keys.ts` is the single source of truth for MSDF key strings — `msdfBitmapFontFamily` (the `BitmapFont` family name), `msdfBitmapCacheKey` (the PixiJS Cache key, defined in terms of the family name so the two can't drift), and `parseMsdfBitmapFontFamily` (the inverse parse). Any drift between how a font is named and how the name is read back is a silent PixiJS Cache miss, so the forward builder and inverse parser are co-located.

Non-glyph overlays go through legacy PixiJS primitives because they're cheap: text decorations (`underline`, `strike`, `underline-strike`) draw via `PIXI.Graphics`, and list prefixes (bullets, numbers) draw via a small `PIXI.Text` per line. Both render in the same container as the BitmapText runs so z-order and effects stay consistent. Decoration is suppressed for any run whose MSDF hasn't loaded yet (matching glyph suppression — avoids floating underlines).

### Layout-snapshot contract

`TextShape.getLayoutSnapshot()` returns the raw `LayoutResult` (`{ layout, fragment, … }`) — same shape it returned before the cutover. Editor overlays (`TextEditOverlayRenderer`, `mapPMPosToLayout`, `screenPosToPMPos`) consume the snapshot unchanged, so caret / selection / hit-testing code never had to know the rendering pipeline changed.

### Helpers (unchanged across the cutover)

Two pure mappers translate PM positions to node-local geometry. Both take an options object and return **logical-axis** coordinates (the caller composes writing-mode → physical rotation):

- `caretPosition.ts` — `mapPMPosToLayout({ pmPos, layout, containerInlineSize, storedMarks }) → CaretPosition` where `CaretPosition = { line, inlineStart, blockStart, blockSize, fontSize, color }`. `containerInlineSize` is the **text node's box width** (e.g. `transform.width`) — used by the same `lineStartX(line, boxWidth)` the renderer uses, so alignment offsets (center / right / future RTL) line up with the painted glyphs. Caret height/color follow the editor convention "following char on the same line → preceding char → `storedMarks` → defaults". Leading-position rule: at a boundary `pmPos === lines[i+1].pmStart`, the caret lands on the NEXT line (`lines[i+1]`) so the leading edge of the next line owns the boundary position.
- `selectionRects.ts` — `buildSelectionRects({ from, to, layout, containerInlineSize, flowExtension? }) → SelectionRect[]` returns one rectangle per visible line touched, clipped to glyph bounds. `flowExtension` (defaults to `true`) extends non-last lines to the container's inline-end so wrapped selections paint to the edge. Empty lines inside the selected range get a thin marker rect (`isEmptyMarker: true`).
- `hitTest.ts` — `screenPosToPMPos({ screenX, screenY, layout, hostRect, scale, containerInlineSize }) → number` is the inverse: a click in screen-space to a PM position. `containerInlineSize` must be the same box width passed to the mappers above.

`shapes/text/fontString.ts` exports `buildCanvasFontString(run)` — italic-aware CSS font shorthand (`style weight size family`) used by `wrap.ts` (layout measurement) and `truncate.ts` (ellipsis-fit measurement). Both must produce identical strings or truncation drifts from the laid-out glyphs.

### Known v1 limitations

- **COLRv1 color emoji** — not yet supported by the SDF baker; affected glyphs render with alpha coverage only.
- **Decoration sub-marks** — only the four `textDecoration` states (`none`/`underline`/`strike`/`underline-strike`) are drawn. The richer dashed/wavy sub-marks from the engine schema are not yet rendered.

## Text-edit overlay

`TextEditOverlayRenderer` (`src/rendering/TextEditOverlayRenderer.ts`) draws the in-canvas caret + selection rectangles while a text node is being edited. It lives on the **ui** layer, activates from the editing state (`getEditingState().nodeId`), and reads the active node's layout via duck-typed `getLayoutSnapshot()` on the `NodeSyncRenderer` shape registry — no `instanceof TextShape` coupling. The renderer is split into orchestrator + `textOverlay/{drawCaret, drawSelection, snapshotLookup}.ts`; the orchestrator owns the container hierarchy (selection layer behind, caret in front) and the blink ticker, and the helpers do the geometry.

Caret behavior: 1px screen-stable vertical line, height = `fontSize × lineHeight` at the cursor, color sampled from the active text-color mark, `CURSOR_BLINK_INTERVAL` (530ms) blink that resets to "solid" on every cursor / selection change. Hidden when the selection has a range.

Selection behavior: per-line rectangles built via `buildSelectionRects`, painted with the theme's `selectionColor` at alpha 0.3, with a 4px marker rect drawn on empty lines inside the range. The caret is suppressed whenever the selection is non-collapsed.

## Config (`src/config.ts`)

All canvas constants live here — `DOT_SPACING`, `SELECTION_HANDLE_SIZE`, `CORNER_RADIUS_*`, `MIN_SCALE`, `MAX_SCALE`, `ZOOM_SENSITIVITY`, `MIN_DRAG_THRESHOLD`, `DROP_OVERLAP_THRESHOLD`, `FRAME_ENTER_DELAY`, `SLICE_OUTLINE_HIT_PX`, `CURSOR_BLINK_INTERVAL`, `PANEL_WIDTH`, `CONTAINER_LABEL_*`, etc. Never hardcode these in individual plugins.

## House rules

- Renderer code never imports `zustand`, `@repo/workspace`, or any store directly. Always go through `CanvasStateProvider`.
- Writes to the scene graph happen inside `ctx.state.commit(label, fn)` so the consuming app can wrap them in a labeled undo transaction.
- Per-frame gesture updates write to presence, never to the graph.
- New gestures live in `interactions/gestures/`. New renderers in `rendering/`. New shape types in `shapes/` + register with the factory.
- Renderers must implement `shouldUpdate(dirty)` and short-circuit when nothing relevant changed.
- Don't branch on `node.type` for per-type behavior. Read it from the engine's `typeConfig` accessors (`getHitTestConfig`, `getGeometryConfig`, `getCreationConfigByType`, `getEditingConfig`, `isInertContainer`, …). If the field doesn't exist yet, add it to `NodeTypeConfig` in the engine — don't fork a switch here.

## Testing

```bash
pnpm renderer:test
pnpm renderer:test:watch
pnpm renderer:check-types
```
