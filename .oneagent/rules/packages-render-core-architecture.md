---
name: "@repo/render-core architecture"
description: "Architecture and API docs for @repo/render-core"
globs: "packages/render-core/**"
applyTo: "packages/render-core/**"
paths:
  - "packages/render-core/**"
---

# @repo/render-core

The Rust/Skia rasterization engine for the Crystal canvas. It consumes a binary, read-only scene mirror and renders the same drawing model through WASM/WebGL in browsers and Metal in the native Apple host.

`@repo/renderer` owns TypeScript interactions, projections, scheduling inputs, and protocol serialization. Render-core owns scene decoding, tile scheduling, rasterization, readbacks, and platform surfaces. It does not import or mutate the workspace document.

## Runtime boundary

```text
@repo/engine SceneGraph
          │ dirty pull
          ▼
@repo/renderer DeltaSerializerV2 + ChromeProducer
          │ binary protocol / registered bytes
          ▼
render-core RenderState
  ├─ flat scene mirror
  ├─ tile grid + scheduled work
  ├─ Skia paint pipeline
  ├─ text, image, instance, and effect resources
  └─ readback and export
          │
          ├─ browser: Emscripten WASM + WebGL
          └─ native: RenderHost thread + Metal
```

The scene channel is one-way. Renderer-to-TypeScript results are explicit readbacks: text layout/extents, frame metrics, pixel samples, raster exports, and PDF exports.

## Architectural invariants

- **One paint model.** Both hosts execute the same `RenderState` and Skia drawing code. Platform-specific code is limited to context and surface creation.
- **Corners come from the model.** Every rounded or smoothed corner (rectangle, polygon, star) is built by `render/geometry/corner_kernel`, a transcription of `@repo/engine`'s corner kernel, and held to it by committed corpora the model writes. The renderer owns no corner mathematics of its own. The one stated exception is that a box without smoothing is painted as a Skia `RRect`, the exact circular arc the kernel emits as a cubic, which the box corpus bounds rather than assumes.
- **Flat scene mirror.** Shapes live in pooled vectors and indexes rather than per-node retained display objects.
- **Cached tiles.** Dirty tiles are scheduled, painted, and retained under a byte-budgeted LRU. Scene traversal is culled to relevant tiles. Tiles painted while something moves have aliased edges. Once nothing moves, the visible ones among them are repainted and the other tiles are left alone (`tiles::restore_edges`; a page with a background blur is repainted as one view), so a pan over tiles painted at rest only copies them.
- **One tile per screen region.** During a zoom, fresh tiles, older live tiles and retained generations can all hold a region. Compose draws the newest and only what it leaves uncovered from the next (`render/engine/tile_layers`), because a translucent effect drawn by two tiles reads as a larger, darker one. An effect must also bake at the same document size at every scale: a drop shadow wider than Skia's mask blur can hold is evaluated per pixel (`render/effects/wide_shadow`).
- **Render on demand.** A clean renderer sleeps. Work budgets return `Full` or `Partial`; partial work resumes from continuation state.
- **A view at rest is copied, never resampled.** A tile drawn at the scale it was baked at lands on whole device pixels and is copied without a filter (`compose::blit_visible`). Once nothing moves, the pan is rounded for everything the core draws, tiles, background and chrome alike (`RenderState::rest_camera`); the editor's camera already rests on whole pixels, so this changes nothing there and holds for every other host. While the view moves, the camera stays exact. A tile between two pixels and a tile of another scale are then drawn with a linear filter, which also softens the edges painted in motion.
- **Incremental updates.** Ordinary deltas process changed nodes and authoritative reorders. Bulk deltas seed or recover the complete mirror.
- **Hidden subtrees cost no tile work.** A node whose own `visible` flag or an ancestor's is off is not indexed into the tile grid: adding, editing or removing it schedules and invalidates no tiles. Hiding indexed content dirties the tiles it leaves; showing it indexes it again. Hidden text that an incremental delta adds is laid out in the background (at most 16 paragraphs a frame, only when no visible text is owed, and only on frames rendered for other work; it never keeps the loop awake) into the retained paragraph cache, so its reveal finds it ready. Images, instance snapshots and program bakes of hidden content are still prepared only once it is visible.
- **A reveal appears at once.** A delta that turns a hidden node visible (with no hidden ancestor) holds the tiles on screen that the revealed subtree's indexed paint reaches at the pixels they showed (copy-on-write snapshots, a tile still stretched from an older zoom held at that stretched picture, a blank tile held blank) until those tiles are baked at the current factor and resource discovery, text layout, deferred snapshots and effects are ready. Then all of them change in one presented frame. Images whose bytes, decode or texture upload are pending can show as placeholders and repaint when the texture arrives. Tiles the reveal does not reach keep updating while it is held. The hold keeps the loop rendering `Partial`, respects the per-frame work budget, and ends after 30 frames, on a bake-factor change or on a bulk, whatever is ready by then. The 30 frames count from the first reveal of a hold: a reveal arriving while one is held joins it and gets only what is left of that allowance, possibly a frame or two, so back-to-back reveals cannot keep old pixels on screen indefinitely, but the later one may still appear in tile waves. The sender stages a large subtree by streaming it under a root whose `visible` flag is off, then flips that flag in one small delta.
- **Explicit resources.** Font and image bytes travel on registration channels rather than inside scene records and must be re-registered after context recreation.
- **Text is covered by where it paints, not by its box.** A text node draws outside its logical box in every direction: a swash past the right edge, a synthesized oblique's slant, a negative left side bearing, ink above the origin at a small line height, an authored underline below the block. `render/text/ink` measures that once, at layout time, into `CachedText::paint_ink`, and `text_paint_extent` unions it with the box and the laid-out block. The tile index, the per-tile cull, the PDF island plan and export framing all read that one rect, as a LOCAL rect each caller maps through the node's own affine, so rotation and skew are exact rather than a skipped case. The logical box never grows to contain the overhang, and selection chrome stays the logical box.
- **An authored contour is covered by where it paints too.** A Path's vertices and a Line's or Arrow's points are not tied to the box (an agent or an import may leave them past it), so `render/paint_extent::body_paint_extent` is the one place that decides a body's extent: Text through `text_paint_extent`, a Path through its tight contour bounds (cached once on `PathData` at decode, anchors and cubic extrema, scaled to the effective box as `fit_to_box` scales the contour), a Line/Arrow through its points, every other kind exactly its box. The tile index, the per-tile cull, retained recording bounds, a leaf's layer-blur bounds, export framing, program-effect bodies and subtree/instance snapshot bounds all read it, so the canvas draws an overflowing contour exactly as an export does. A contour inside its box yields the identical box rect. Polygon and Star cannot overflow: `radial.rs` normalises their contour into the box.
- **The shadow of a box stores nothing.** On the GPU it is evaluated per pixel at every size (`render/effects/wide_shadow`), so a new scale, position or angle costs the same as an old one. Skia's mask blur would keep a blurred picture of the box for each of them. The part an opaque box covers itself is skipped, but for the soft edge of a clip, where it shows. A CPU canvas still uses the mask, up to the size it can hold.
- **Screen-space chrome.** Selection, handles, labels, guides, marquee, and other editor chrome use device-pixel coordinates; document content uses world coordinates.
- **Labels arrive placed.** A chrome label record is a RESOLVED PLACEMENT, not a box: a world anchor on the edge the label hangs off, the readable tangent and outward normal, the outside gap in CSS pixels, and an alignment along that tangent. This core projects the anchor, keeps the directions, applies the gap and paints; it does not choose an edge, a corner or a side, because the layer that owns collision, ellipsis and hit testing already chose one and everything has to agree with that choice. There is one presentation and no kind to select it: every label is plain glyphs in its own colour. The selection size badge used to be a second one, a filled pill whose padding and corner radius lived here, and is now an ordinary accent label like the container name it faces, which left the kind byte carrying nothing and it was retired to `_pad1`.
- **Injected capabilities.** Time, images, instances, and text layout enter through explicit providers with inert defaults.
- **Bounded work and memory.** Tile baking, text layout, decoding, snapshots, and cache eviction have explicit budgets or caps.

## Source layout

```text
src/
├── lib.rs                 crate modules and raster smoke surface
├── main.rs                Emscripten link entry for exported WASM symbols
├── wasm_api.rs            browser host exports and WebGL RenderState lifecycle
├── budget.rs              GPU and tile-cache byte budgets
├── metrics.rs             frame work counters and packed metrics
├── delta/                 generated binary-layout constants
├── scene/                 flat shape pool, delta reader, paint data, modifiers
├── tiles/                 tile index, pending scheduler, texture pool
├── render/
│   ├── engine/            RenderState orchestration, frames, resources, exports
│   ├── chrome/            screen-space editor chrome drawing
│   ├── effects/           shadows, blur, backdrop effects, painted reach
│   ├── geometry/          the shared corner kernel, boxes, radial, paths, caches
│   ├── images/            image fit, crop, tile, detail, adjustment, and placeholders
│   ├── paint/             tile-local paint walk, culling, fills, groups
│   ├── paints/            colors, gradients, blend, and shader helpers
│   ├── text/              text layout, painting, styles, lists, readbacks, metrics, painted ink
│   └── frame/background/transform/strokes/instances…
├── text/                  font registry and text document/provider model
├── export/pdf/            vector PDF emission helpers
├── platform/metal.rs      Apple Metal context, surfaces, and layer target
├── native_api/            threaded native RenderHost and message protocol
└── testing.rs             golden-image and rendering test helpers

schema/delta-v2.json       cross-language delta schema
scripts/build-wasm.sh      Emscripten build into dist/
examples/                  native Metal window and benchmark harnesses
tests/                     protocol, golden, parity, budget, host, and export tests
golden/                    approved reference images
```

## Delta protocol

`schema/delta-v2.json` is the source of truth for the fixed binary layout shared by the TypeScript writer and Rust reader. Generated constants live in:

- `@repo/renderer`: `src/render-core/generated/deltaLayoutV2.ts`;
- render-core: `src/delta/generated_layout_v2.rs`.

Records contain a fixed core plus optional component sections. The reader validates magic, protocol version, bounds, IDs, and section lengths before mutating the mirror. A bulk snapshot resets interned IDs and establishes parent-before-child state; incremental records upsert, remove, or reorder changed parts.

Lists carry a u16 count. The ones that grow with what people draw and write (the points of a line, the outlines of a path, the vertices of an outline, the paragraphs of a text, the spans of a paragraph) can outgrow it: `longCount` in that field means that the count follows the header as a u32. The writer cuts every other list of a layer at 65,535 and warns once, so one layer never keeps a page from drawing.

Change the JSON schema first, regenerate both sides with `pnpm gen:delta`, and keep byte fixtures and cross-language round-trip tests in the same change.

## Rendering pipeline

Each frame runs under a shared deadline:

1. Apply pending scene and resource work.
2. Update dirty-space indexes and tile priorities.
3. Layout budgeted text and prepare assets/instance snapshots.
4. Paint dirty tiles with required bleed for effects.
5. Compose retained tiles, the canvas background, and screen-space chrome.
6. Present the surface and publish frame metrics.

The tile index is stable across ordinary zoom movement. A settled zoom changes the bake scale and refreshes texture content without rebuilding scene ownership for every tile. However small the zoom was, the view ends on tiles baked at its exact scale (`tile_space::retile_needed`). While the scale still changes, however slowly, the camera follows the pointer exactly and tiles up to one percent off are stretched (`retile_due_in_motion`). Two bake scales are the same only when they are equal; a tolerance would leave a stretched tile on screen for as long as the view is still. Only two samples of the same scene make a zoom: a scene starts settled at the scale it is placed at, on a new renderer and on one reused for another page, so its first complete frame already holds its instance snapshots. A zoom-in past twice the baked scale bakes anew during the gesture. A zoom-out does so from one and a half times, about where the tiles painted around the view end, and for the scale it reaches 150 ms later (`settle::ZoomSpeed`), but no farther than the editor zooms, so that the new tiles do not shrink away from the edges while they are painted. Beyond the edges of a view whose scale still changes, only the tiles it reaches within 100 ms are painted, as it grows and as it travels, so none of them in a plain zoom-in (`tile_space::zoom_interest_rect`): all of them are painted again for the next scale. Until the view is there, those tiles are coarser than it: they fill what is empty and neither cover nor drive out finer ones, so a zoom-out that stops short stays sharp. An edit ends that until the zoom rests: it shows as soon as it is painted, and tiles are painted for the view, not ahead of it. The first step after a rest has no pace yet and is painted for its own scale. Visible tiles are baked nearest to the middle first, but those that still show what was there before an edit come before the rest, and those that nothing covers yet before those that only sharpen, each with the rest of its 2×2 block (`tiles/pending`, `TilePriority`). An edited tile that was painted before goes without neighbours that never were, and keeps its place when the scale changes before its turn.

Step 3 looks for what the view needs only where there is something to find: a scene with no text, instance, image or program skips the search, and the first edit that adds one brings it back.

While the camera or a layer moves, tiles are painted simplified. When it stops, the visible tiles painted that way are painted again in place; the others already hold their final pixels. A scene where a blend mode, a blur or another effect reads what surrounds it repaints all visible tiles.

## Drawing domains

The core handles all engine node kinds and the shared paint model, including:

- solid and gradient fills, per-side strokes, dashes, blend modes, and group opacity;
- Bézier paths, even-odd holes, arrows, rounded corners, and squircles;
- clipping containers, slices, layout/grid chrome, selections, guides, and labels: the last of which are painted from a transported placement rather than from a box, so a name or a size badge follows the edge it was placed on however its element is turned;
- the hover outline, which is a variable-length world-space CONTOUR on the chrome wire (anchors plus absolute bezier handle endpoints, grouped into rings) rather than a box, and is stroked as one closed Skia path per ring;
- drop/inner shadows, layer blur, and background blur;
- image fit/crop/tile/adjustment behavior and mipmapped assets;
- component instance snapshots;
- glyph-run text, wrapping, lists, case, decoration, selection geometry, and layout readbacks;
- raster node export and vector PDF export.

PDF effect/instance islands are planned once from an export-owned effective
instance projection. Bounds and island paint consume that same projection. One
island remains capped at 4096×4096 pixels. A shared 512 MiB checked budget covers
the complete PDF export: pictures and islands, effective-instance projection
payload, vector/chunk/final-output allowance, and embedded-font allowance derived
from positioned glyph runs and sfnt table sizes. A picture is reserved from its
header before any pixel is decoded, a failed decode is refunded, and the
serialized document is checked before publication. Effectively hidden physical
and virtual subtrees are pruned before their children, assets, or targets consume
work. Hard scene/projection limits and the byte ceiling fail atomically instead of
returning partial bytes. The public terminal status distinguishes the byte ceiling
from scene-work exhaustion.

## Images on the canvas

An image is drawn from a texture the size of its on-screen footprint (rounded
up to whole pixels, never above native, at most 2048 px on its long edge), so
a photo is as sharp as the vectors beside it. The source is brought down by
area averaging (`raster_prep::downsample`) and the texture is sampled with a
Catmull-Rom cubic near 1:1, since bilinear sampling at the fractional pixel
offset every image sits at halves its fine detail. The footprint follows the
bake scale, so the texture is replaced once a zoom settles, never during the
gesture: one resample per visible image per settled zoom, on the preparation
pool. Until then the resident texture keeps
drawing, minified through an unbiased trilinear mip chain
(`canvas_context_options`) or magnified bilinearly.
A drag draws an image by the same rule. Its body is never recorded: texture and
filter follow from its size on the screen, which a recording does not know.

An image set to `pixelated` (`ImageRef::pixelated`) is enlarged with its nearest
texel instead, on the canvas and in exports, so every source pixel stays one
solid block. That holds only for texels that are source pixels: drawn below its
native size, or from a smaller stand-in while a zoom settles, it is drawn as any
other image.

Tiles that draw an image whose new texture is still being prepared keep their
previous pixels until it is uploaded (`engine/image_hold`), for at most 30
frames, so a settled zoom changes each image once. Uploads share a per-frame
budget of `MAX_IMAGE_UPLOAD_BYTES_PER_FRAME` and `MAX_IMAGE_UPLOADS_PER_FRAME`;
the first upload of a frame always fits.

Zoomed in past the 2048 px texture, an image is drawn from a detail
(`render/images/detail`, `engine/image_detail`): the part of the source its
tiles show, prepared from the source at the resolution it is drawn, at most
8192 px on its long edge. Draws report the part and resolution they need while
tiles bake; the pass after the frame prepares it on the preparation pool,
uploads it within the same budget and repaints the image's tiles. Its size is
bounded by the tiles on screen and in the interest ring, not by the photo, so
sharpness has no zoom ceiling. A draw uses the detail only when it covers the
whole visible part at about the resolution needed, so each pixel has one
source. A detail stays through a zoom-out, so a zoom back in finds it, until
VRAM is short: then unused details are dropped first, and a cold image loses
both.

The preparation pool decodes and resamples off the render thread on both
hosts. Native runs up to four threads. The wasm build has no threads, so the
web canvas hands each job to a worker running a second instance of the same
module (`raster_prep::remote`). After each frame the host takes the jobs
(`raster_prep_take_jobs`), sends a registration's encoded bytes the first time
the worker needs them, and copies each answer once, into a buffer the module
hands out (`raster_prep_answer_buffer`), before `raster_prep_complete` passes
it to the next frame to upload. On both hosts a prepared raster has no mip chain:
the upload builds it on the GPU from the texture already at its drawn size.
The worker keeps each photo's decoded source and its halvings, up to 512 MiB,
least recently used first. It drops a source once its registration is gone
(`raster_prep_take_retired`). A registration's encoded bytes live in both
modules for as long as it does: the worker's copy is the one it decodes
again after trimming, so only decoded sources count against its 512 MiB. The canvas keeps only the uploaded raster and
the photo's native size, never its full decode. A worker that stops (a panic
aborts a wasm module, or its heap is full) is replaced, and every job it owed
is posted to the new one with its bytes; a job that stopped two workers is
answered with nothing and its image shows the placeholder. A worker that fails
to start is started again, waiting longer each time. The canvas never prepares
on its own thread, so a settle (`settleToFullApplied`) waits for the worker's
answers between drives. A detached or export renderer without the worker
prepares within its frames.

Every host registers an image's encoded bytes; render-core decodes them with
Skia. A document's images are PNG, JPEG, GIF or WebP (the `webp` feature);
the product converts anything else when it is brought in. An image decodes
only when its header gives at most `MAX_IMAGE_PIXELS` (16384 × 16384, 1 GiB of
RGBA), so the worker holds one such source and its halvings within the 2 GiB
its module can grow to; before a decode it drops least recently used sources
to make room for it. A larger image, or one Skia cannot decode, shows the
placeholder.

## Images in raster exports

A raster export (node, selection, region) retains each image at the size it
DRAWS it, not at the source's resolution. The resource walk records, per
asset, the largest device size any occurrence paints the whole source at
(honouring fill/contain/cover, the cropped fraction and the tile period), and
snapshotting decodes the source and brings it down to that size, never above
native, by area averaging (`raster_prep::downsample`, the canvas's own
resampler), so a photo drawn at 160 × 120 in a page
preview costs 75 KiB rather than its full decode. A region export prepares only
images whose painted reach, including ancestor effect support, meets the
exported rect.

Each preparation is admitted from the registration's metadata before any
decode. Images are prepared one after another, so each may take up to 384 MiB
while it is decoded and brought down (a large JPEG is decoded at a fraction of its
size, `raster_prep::ReducedDecode`), and only the raster it leaves is charged to
the 128 MiB raster resource budget. An image that cannot fit is painted as the
placeholder and its node is listed in `RasterExportArtifact::images_omitted`
(`image-budget-rejected` in the report), instead of failing the whole export.
The detached renderer, whose wire carries no report, refuses such pixels.

## Large raster exports

A graphics surface holds 4096 px on each side. A picture that fits is painted on
one and encoded by Skia. A larger one is painted in parts (`engine/export/parts`):
bands of rows, each cut into columns when the picture is wider than a surface. Every
part is painted with the same matrix, moved by whole pixels, and its surface is
larger than what it gives by what the blurs in the document read around them. Where
a part has a neighbour it ends within the first 2048 px of its surface: farther out a
graphics chip may place edges up to a pixel off. So no part shows where it ends.

A finished band is read back and packed sixteen rows at a time
(`engine/export/rows`), so an export holds one surface and one band, 64 MiB each at
most, however tall the picture is. PNG goes through the `png` crate. A JPEG is
written as strips, each a row of blocks: with fixed code tables all strips share one
head, and a restart marker separates their data. Images are prepared for the band
they are drawn in and let go of behind it, within 256 MiB; those in a text or under
a program effect, which reads its whole layer, are held from start to end.

A raster export must have fewer than 2^30 pixels. PNG sides can be at most
262,144 px and JPEG sides at most 65,500 px. The file limit is 256 MiB.
A region and a fitted selection preview are always one surface.

## Images in PDF exports

A PDF shows an image as the canvas does, on an image node and as a fill: placed by
the canvas's own fit rules (`render::images::source_rect`, `tile_size`), clipped to
the shape, with its tones and opacity. A tiled one carries its opacity in its paint,
because macOS draws a pattern inside a transparency group upside down. The document
holds each picture once, however often it is drawn (`export/pdf_images`).

A JPEG goes in as the file it is: nothing is decoded and every pixel of the photo
is there. Only what draws it is kept: no camera data (a place, a date), thumbnail
or colour profile (`export/pdf/jpeg`). Any other picture goes in as its pixels, and
so does a JPEG that is damaged or of a kind readers disagree on; a photo with
adjusted tones is pressed as a JPEG again. When all of them, with their place in the
finished document, do not fit three quarters of what is left of the budget at their
own size, all of them go in at the highest one density, in pixels per page unit, at
which they do, each photo as its file or redrawn, whichever is smaller. A picture that still does not fit is
painted as the placeholder and reported as `image-budget-rejected`, one without
readable bytes as `image-asset-missing`. What a raster island shows is prepared for
the island's scale, as a raster export prepares it.

## Programs that hold still

A node whose program reads `time` is painted again every frame, unless its own
knobs keep the clock out of it: `sin(time * speed)` at speed 0 is drawn once, like
any other content, until an edit starts it. Which inputs do that is read from the
source by `stillInputs` of `@repo/paint` and registered with the definition, as
sets of inputs. `ProgramStore::animates_with` asks whether a use has every input of
one set at 0, and no knob, when not 0, beyond 1e-6 to 1e6: the sets are worked out
for such numbers. A program registered without sets stays live while it reads the
clock, and one with a state pass is always live.

The video export decides what moves by the same sets (`programMoves` in
`@repo/product`). Its test of a use is `holdsStill` of `@repo/paint`: change it and
`animates_with` together.

## Programs in exports

Agent-written program fills and effects (`render/programs`) render in raster and PDF
exports through `ExportPrograms`. That provider is frozen: time 0, no pointer, and a
stateful fill draws its first frame on fresh buffers. It never reads or steps the
canvas's state. `pixelScale` is the raster density of the surface being drawn.

**Pinned definitions.** When a raster or PDF export is accepted, it pins the
definitions registered at that moment (`ProgramStore::pinned`, which shares the
compiled effects). A definition registered or removed while the export runs does not
reach its pixels. What the pinned definitions diagnose is forwarded to the live store.

**Bakes.** Every occurrence of a program effect bakes its content on demand, through
the same node-local path the canvas uses. A bake is bounded by
`MAX_EFFECT_BAKE_PIXELS`, a state buffer by `MAX_STATE_SIDE`, and nothing is cached
across occurrences.

**PDF.** A node with a program fill or a program effect becomes a raster island,
including its declared bleed, and is reported `effect-rasterized`.

**Failures.** A program effect that is not drawn is never claimed as drawn. That covers an effect whose content cannot be baked, and an effect that cannot be used at all (unregistered, refused, or a knob count that does not match). Usable effects in the same stack still draw. In each case:

- a raster export lists the node in `RasterExportArtifact::effects_omitted`;
- a PDF island holding such a node is not embedded, and is reported
  `effect-rasterization-failed`.

**Export at a time.** A node export may carry a program time: the wasm host's
`export_node_at` and the native `NodeExportRequest.time_s` (seconds, default 0;
`export_node` is the time-0 call). Every program of that export draws at that time,
with no pointer and nothing pressed. A stateful fill still draws its first state at
the export time: nothing is stepped, so motion that depends on pointer or
accumulated state is absent. Format code 2 returns raw straight RGBA8, row-major and
unencoded, sized by the artifact's geometry. PDF, selection and region exports stay at
time 0.

## Browser host

`scripts/build-wasm.sh` builds `render_core.js` and `render_core.wasm` for `wasm32-unknown-emscripten`. JavaScript creates and registers the WebGL context; Rust wraps the active context in a Ganesh surface.

The exported API initializes the surface, applies deltas, updates viewport/background/chrome/modifiers, registers resources, renders budgeted frames, performs readbacks, and exports output. The loader and concrete `RenderCoreHost` adapter live in `apps/web`.

## Native host

With the `metal` feature, `native_api::RenderHost` owns `RenderState` on a dedicated thread. Callers pass a build closure so non-`Send` Skia/Metal objects are created and retained on that thread.

The per-frame channel is a single message. Scene deltas, viewport, chrome, background, and gesture modifiers are buffered by the caller and shipped as one request/reply `frame_commit`, applied indivisibly so the loop can never paint a half-applied frame. The reply answers once the frame is APPLIED; when the commit carries a profiler visual identity, whether that frame reached the display is claimed separately through a presentation ticket, so the caller's next frame never waits for this one to be shown. The browser host needs no equivalent because its calls already land inside one synchronous tick. Out-of-band state pushes (surface resize, resource registration, debug toggles) stay fire-and-forget.

Canvas animations are sampled for the moment a frame reaches the screen, not the moment it starts rendering. `native_api/present_clock` learns the display's refresh grid from the `presentedTime` of shown drawables. It tolerates missed refreshes, stray or late timestamps and a changed refresh rate. For each frame it predicts the first refresh the frame can still make that no earlier frame has taken, and corrects for frames shown later than predicted. Clip poses, placement transitions, tint fades, frame growth and the acceptance of new instances all use that one time, so an instance's first pose is still the elapsed time it was sent with. Without a trustworthy prediction (no display, the first frames, a display idle for 500 ms, irregular presents) a frame samples at its render start. A frame that loses the prediction holds the last pose rather than moving back in time. The browser host always samples at render start.

Calls that return values use request/reply channels. If a readback arrives while content is dirty, the host drains rendering to `Full` before reading the surface. While it drains, a host without a loop of its own (a detached look) sleeps when only Metal can free the memory its blurs need, until that happens, the time limit passes or the caller cancels; the live canvas never sleeps there. An export is the one request/reply whose reply is deferred: the loop holds it, steps the job between frames, and answers when the job completes, so a long export does not stop the canvas. An idle host blocks on its message channel and issues no frames.

The first time a canvas draws a family it has not drawn before (a drop shadow at a new blur size, a background blur, a clipped or mipmapped image, a glyph run) Metal compiles the pipelines for it inside that frame. With an empty shader cache (a fresh install or update) that cost several hundred milliseconds in the first frame after a large import was revealed. A `LayerTarget` host therefore runs an idle pipeline warm-up once per process (`render/pipeline_warmup`): a private `RenderState` on its own `DirectContext` over the same device renders a probe scene through the real paint code (every effect over a range of radii, loose and inside clipping frames, gradients, images, strokes, group compositing, text, at several zooms and in interaction fast mode) on a utility-priority thread. Metal keeps what it compiled for the whole process and, on disk, for the application. The canvas thread never waits for it: the loop opens a `WarmupGate` only after its first presented frame and only while no frame is owed (no fresh state, animation or continuation), no export is stepping and no read is parked; every warm-up frame asks the gate first. MEASURED on `tests/reveal_stall_metal.rs` with a cold shader cache: the first frame after the reveal fell from 330–650 ms to ~17 ms, the slowest frame of the reveal-zoom-pan script from 330–650 ms to 45–80 ms, and the reveal settles in 0.26–0.4 s instead of 1.2–2.4 s. The warm-up itself takes 6–13 s of idle time and a ~100 MiB transient resource cache when nothing is cached, ~1–2.5 s when the disk cache is warm, and releases everything when it ends. Pipelines it does not probe (program fills and effects, image adjustments, colour glyphs, other blend modes) still compile on first use.

An animation nobody can see is not drawn. The app tells each canvas whether macOS shows any part of its window (`RenderHost::set_window_seen`). While it shows none, `needs_animation_frame` starts no frame and a drawable dropped unshown is not replaced: the display no longer takes pictures, so nothing else would pace them. Edits still draw, once each, so the scene is complete when the window returns, and reads and exports are served as ever. Program and clip time is the clock's and goes on; the first frame after the return shows the current moment. A program that keeps a state of its own takes one step per frame, so its state waits.

`FrameTarget` is the per-frame surface seam:

- `OffscreenTarget` retains and flushes an offscreen surface for tests and benchmarks;
- `LayerTarget` renders into a persistent screen surface and presents a copy of it in a `CAMetalLayer` drawable.

On macOS a `LayerTarget` hands presentation to a camera presenter (`platform/metal/camera_presentation`): the render thread copies each finished frame into a snapshot texture and a worker thread, the only drawable owner, presents it. While native camera input (`native_api::CameraPresentation`) moves and the scene misses its refresh, the worker reprojects the last snapshot at the newer camera, so loaded content keeps following the gesture. At most two pictures are on their way to the display, which fills every refresh when each is seen two refreshes later and leaves the last drawable to the scene. A display that shows sixteen moved pictures in a row only in the third refresh gets three; a busy moment does not. A snapshot shown only through such a reprojection is not one of them, so it holds back neither the next one nor the painting; only an animation, which has nothing to show between two pictures, is painted once for each. The worker hands over one picture per refresh (`output_pace`): a fresh scene as soon as the refresh is free, a reprojection 6 to 3 ms before it, so that a scene finishing until then is shown instead. It waits for one refresh only, chosen once the picture is ready and the display has a place for it: woken too late for that one, it goes at once. While the rhythm of the display is unknown, a reprojection waits 9 ms after its camera and 24 ms after the last fresh scene. A zoom is reprojected as well. What keeps its own size on the screen may not be scaled along: the pixel grid, the editor's chrome and an agent's animations, together the overlay (`render/overlay`). So no scene of this target holds it, at rest, in a pan or in a zoom. The render thread hands it out beside the snapshot, and the worker paints it over every picture for the very camera it presents (`overlay_painter`: the code every other target paints it with, on a small Skia context of its own, whose memory counts towards the canvas's budget and is given back once nothing moves). A picture that cannot be painted is dropped, and the scene holds its overlay until the canvas gives its derived resources back. An animation's image is painted from the variant of the scene's scale while the picture is stretched. A reader of the screen gets it painted in first. Only until that context is ready, in the first moments after the start, does the scene hold its overlay; such a scene is moved, but not scaled. The dots of the page lie on the design and are scaled with it for that moment. Native motions not yet acknowledged by the editor are replayed onto each receipt, up to 4096 of them.

A pass that has nothing new to show takes no drawable. On a camera-presented target the loop submits it to the GPU privately (`FrameTarget::finish_private_raster`) and goes on as soon as the GPU is done rather than at the next refresh; one such pass is on the GPU at a time, or two while a file opens, so that the next is prepared as the last is painted. In view, new state, clocks and readbacks keep the ordinary path. Two kinds of `Partial` frame qualify: a continuation that only carried on a group of tiles still being painted, and, while a file opens, any unfinished frame but an animation's, new state included, until a display has shown the scene the cover was granted for or a newer one. Such a frame waits for no drawable and no display. For the second the page says until when it hides the canvas (`read_presentation_state` with `coveredUntilMs`, at most 5 s). It asks for a quarter of a second less than it will wait itself, so a scene that takes longer is uncovered on what is drawn of it. Zero ends the permission at once: the page sends it when a read fails and when its wait is cancelled, before another page can ask. Tiles that a hidden pass finished go to the display with the next pass after the permission has ended, also when that pass only carried on a group.

A camera in motion exposes strips no current-factor tile covers yet, so a `LayerTarget` host keeps a zoom preview (`render/engine/zoom_preview`) to fill them. Once a view is fully drained at its bake factor (nothing pending, no animation, modifier, reveal or fast-baked tile) its tiles become candidates, and a candidate whose surface is unchanged when it later retires (a settle or a ghost prune) is kept as an image, closest to each visited view's centre first. While the loop is idle on such a view it also captures one scene-only overview texture of the whole viewport, at most 1024 px on its long side (`platform/metal/zoom_overview`); the camera presenter samples it where neither its reprojected snapshot nor the rim has pixels. The rim (`zoom_preview/rim`) is the design just outside the view: 1.6 times the view at a third of its density, copied from the tiles painted around it with every scene of a moving view, and once for a view at rest. It is as fresh as the scene it belongs to: a tile that still waits for an edit is left empty in it. Its pictures, three at most and of two million pixels at most each, are charged to the tile pool's preview share before the retained tiles are, and it is left out where the pool has no room for them. Compose draws preview tiles, then the overview, only into what no live tile or retained generation already shows, so each pixel has one source. Any content change, a smaller budget or memory pressure drops the preview. An image resampled after a settled zoom, or given a detail, is the same picture at another resolution (`ResourceChange::Resolution`): it releases recorded paint but keeps the preview, so a zoom back out still finds the views it left. Its pixels are charged to the tile pool: retained preview tiles and overview frames still held by a presentation are capped at a quarter of the pool (at most 48 tiles) and shrink the live pool's target by what they hold, so the two together stay within the pool's budget. The scheduler always includes the visible tiles and uses the remaining slots for nearby tiles, nearest first.

A canvas that has drawn nothing for five seconds gives cached GPU memory back, 4 MiB at a time with input served in between, until the live tiles, the zoom preview and four screens' worth remain, or the desktop budget's Skia cache if that is less. It never drops a tile and never waits for the GPU.

A host's GPU budget is fixed unless its caller passes one. The macOS app sizes its main canvas to the device (`platform::metal::device_budget`, `VramBudget::for_device`): a quarter of the Metal device's `recommendedMaxWorkingSetSize`, never below the 512 MiB desktop budget nor above 4 GiB. The tile pool keeps its own 256 MiB ceiling, so the extra room goes to image textures and instance snapshots. Further canvas outputs keep the fixed budget, so several canvases never multiply the device-sized share. While the system reports memory pressure (`RenderHost::set_memory_pressure`, which the app drives from macOS's memory-pressure source), a canvas holds itself to no more than the desktop budget and sheds the rest; the resource owner's quota is unchanged, and applies again once the pressure passes.

`shutdown()` is idempotent and `Drop` joins the render thread. Channel failure is reported as `HostDead` to the application host.

## Verification

From the repository root:

```bash
pnpm --filter @repo/render-core test
pnpm --filter @repo/render-core check-types
pnpm --filter @repo/render-core lint
pnpm --filter @repo/render-core build:wasm  # requires the pinned emsdk
```

Direct Cargo equivalents:

```bash
cargo test
cargo test --features metal
cargo check
cargo clippy -- -D warnings
```

Metal tests cover native-host parity, surface resizing, effects, text budgets, images, cache eviction, sampling, exports, and committed goldens. Cross-language fixtures pin the TypeScript writer against the Rust reader. Set `UPDATE_GOLDEN=1` only when intentionally approving new reference images.

## Known limitations

- A component instance nested inside a baked snapshot paints inline within that bake rather than getting a cached snapshot of its own, so the content is correct but the amortization is one level deep.
- A background blur samples only the tile plus its bleed margin, so a radius wide enough to reach beyond that margin blurs against the clamped edge rather than the true neighbouring content: the same bound the layer-blur path accepts.
- The wire representation does not currently distinguish a normal-blend container that explicitly requests isolation from pass-through behavior.

## Development rules

- Never branch on `EffectKind` in a caller. Per-effect behaviour is stated once in `render/effects/registry`; add a field there and read it through an accessor. The registry is exhaustive, so a new kind cannot compile until every question (paint scope, painted reach, tile bleed, level-of-detail, blur fusion, text glyphs, PDF emission) has an answer.
- Keep platform conditionals inside platform/context/host boundaries.
- Keep render-core read-only over the document model.
- Keep protocol inputs validated before changing mirror state.
- Preserve render-on-demand scheduling and continuation state for new asynchronous work.
- Add resource bytes through registration channels, not scene records.
- Reuse one geometry/paint calculation per concept and pin unavoidable TypeScript/Rust twins with equivalence tests.
- Document memory, quality, and correctness limits explicitly when adding a drawing domain.
