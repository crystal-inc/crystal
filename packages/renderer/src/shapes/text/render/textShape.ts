/**
 * VELLO MIGRATION NOTE (future work):
 * The renderer plans to eventually migrate from PixiJS to Vello (or whatever
 * Linebender ships as production-ready by 2027). To keep this path open:
 *
 *   - The text pipeline's public interface is `getLayoutSnapshot()` →
 *     LayoutResult shape. Keep this stable. Vello will consume the same.
 *   - The atlas + rasterizer (Skia CPU MakeSurface + drawGlyphs) are
 *     renderer-agnostic — they produce RGBA pixel buffers. Vello can consume.
 *   - The Sprite-per-glyph emission is PixiJS-specific and will be replaced
 *     wholesale during migration. Don't add deep PixiJS-specific tricks here
 *     (e.g., custom Mesh, custom shader, BatchableMesh hacks). Stay on the
 *     standard Sprite path so the swap is mechanical.
 *   - Font loading (manifest + lazy fetcher + bundled fallback) is also
 *     renderer-agnostic. No changes needed there for the migration.
 *
 * Also: do NOT switch text rendering to GPU rasterization (Skia GPU surface
 * sharing, Slug, etc.) before the Vello migration. Three independent blockers
 * (researched 2026-05-23):
 *   1. CanvasKit can't share WebGL2 context with PixiJS (Emscripten handles)
 *   2. CanvasKit GL backend has no `MakeFromBackendTexture` JS binding
 *   3. CanvasKit WebGPU removed in M118; Graphite integration unscheduled
 * Slug ports are alpha (countertype/three-text warns "API may break through
 * Summer 2026"); Vello on web not ready until 2027.
 * Industry-leading design tools kept HarfBuzz + atlas in their recent WebGPU
 * rewrites (Sep 2025) — strong signal that vector-on-GPU isn't the right
 * answer yet.
 *
 * For real next-gen GPU text, that's a post-Vello concern.
 */

/**
 * TextShape — CanvasKit + atlas + Sprite-per-glyph pipeline.
 *
 * Layout pipeline (engine-side, unchanged): `layoutTextDoc(fragment, options)`
 * produces a `LayoutResult` with lines/runs and pm-coordinates. This is the
 * authority for wrap, alignment, truncation, list prefixes, paragraph attrs.
 *
 * Rasterization pipeline: for each `LayoutRun`, we re-shape its text through
 * CanvasKit to get glyph IDs + per-glyph advances. Each glyph is rasterized
 * into a shared atlas via `TextAtlasService`; the atlas tile is rendered as a
 * standard `PIXI.Sprite` whose texture frame points at the tile. Atlas pages
 * are RGBA8 with the glyph alpha replicated across RGB so the Sprite's tint
 * × texture multiply yields a correctly-tinted glyph.
 *
 * Why Sprite-per-glyph (not a single custom-shader Mesh): PixiJS v8 does NOT
 * auto-bind global/local uniforms (`uProjectionMatrix`, `uWorldTransformMatrix`,
 * `uTransformMatrix`) to custom Mesh shaders created via `Shader.from()`. With
 * a custom shader the transform never reaches the vertex stage and glyphs
 * render outside clip space. Standard Sprites use PixiJS's built-in sprite
 * shader, which IS uniform-bound automatically, and sprites that share a
 * texture get batched by the renderer — so the throughput hit relative to a
 * single mesh is modest in practice.
 *
 * `getLayoutSnapshot()` exposes the raw `LayoutResult` for editor overlays —
 * same shape the engine-side helpers (`mapPMPosToLayout`, `screenPosToPMPos`)
 * expect.
 *
 * Deferred follow-ups (real findings from PR #24 self-review, sized for a
 * follow-on PR so this one stays mergeable):
 *   - A2: split TextAtlasService into AtlasGpuPages + Rasterization halves.
 *   - Sprite pool — reuse per-glyph Sprite instances across recomputes
 *     instead of destroy/recreate, to lower GC pressure on rapid typing.
 *   - Lazy italic font loading — bootstrap currently fetches both Regular
 *     and Italic upfront; the italic binary is only needed when an italic
 *     run actually paints.
 *   - Loading-state UX during CanvasKit boot — initial paragraph shows up
 *     a frame after the WASM resolves; consider a skeleton or fade-in.
 *   - C1 / I1 follow-on test refinements — TextShape recompute preemption
 *     and onDestroy cleanup currently rely on Playwright coverage because
 *     the unit-test mock chain runs past the ~200-line threshold. Track
 *     in `__tests__/shapes/text/render/textShape.test.ts` (skipped stubs).
 */
import * as PIXI from 'pixi.js';
import type * as Y from 'yjs';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../../../core/EnginePlugin';
import { BaseShape } from '../../BaseShape';
import { layoutTextDoc, lineStartX } from '../layout';
import { logicalToPhysical } from '../logicalToPhysical';
import type {
  AutoResizeMode,
  LayoutOptions,
  LayoutResult,
  LayoutRun,
  TextTruncation,
  VerticalAlign,
} from '../types';
import { getNearestRegistered } from '../canvaskit/fontRegistry';
import { shapeRunWithSkia } from './skiaRunShape';
import type { TextAtlasService } from './TextAtlasService';
import {
  sizeBucketFor,
  viewportScaleBucketFor,
  encodeAxes,
  parseColorToTint,
} from './textShapeHelpers';

interface TextState {
  doc: Y.XmlFragment;
  autoResize: AutoResizeMode;
  verticalAlign: VerticalAlign;
  textTruncation: TextTruncation;
  boxWidth: number;
  boxHeight: number;
  maxLines: number | null;
  /**
   * Snapped viewport scale (`viewportScaleBucketFor`). When this changes, the
   * effective bucket for every glyph in the paragraph has shifted at least
   * one ladder rung and the atlas tiles need re-rasterization at the new
   * effective size. Smooth pinch-zoom that stays inside one bucket leaves
   * this unchanged → recompute is skipped → cache stays warm.
   */
  scaleBucket: number;
}

export class TextShape extends BaseShape {
  private textContainer: PIXI.Container;
  private currentDoc: Y.XmlFragment | null = null;
  private observer = (): void => this.markDirty();
  private dirty = true;
  private currentState: TextState | null = null;
  private layoutCache: LayoutResult | null = null;
  /**
   * Display objects currently attached to `textContainer` for the latest
   * paint — one Sprite per rendered glyph, plus the overlay container holding
   * decorations and list prefixes. We hold them so `clearSprites()` can detach
   * and destroy them as a unit when the layout changes.
   */
  private currentSprites: PIXI.Container[] = [];
  private recomputeToken = 0;
  private destroyed = false;
  /**
   * True after a `buildSprites` pass that skipped at least one run because
   * its font wasn't registered. The next `onUpdate` (triggered by the atlas
   * service's `markAll()` on font load, or any other engine dirty signal)
   * forces a re-recompute regardless of `TextState` equality — without this
   * the just-loaded font has no path to repaint the previously-blank runs.
   * Cleared by the next `buildSprites` that finishes without skips.
   */
  private hasMissingFontRuns = false;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.textContainer = new PIXI.Container();
    this.container.addChild(this.textContainer);
  }

  protected drawShape(_g: PIXI.Graphics): void {
    // Text has no vector geometry — rendering happens via per-glyph Sprites.
  }

  /**
   * Text paints under the Figma model: glyphs scale visually with the canvas
   * zoom (a 16px font at zoom 2× appears 32 screen px tall — same as
   * rectangles and every other primitive) AND stay crisp because we
   * re-rasterize each glyph at its EFFECTIVE screen pixel size whenever the
   * viewport scale crosses an exponential ladder rung.
   *
   * Reporting `true` here makes `NodeSyncRenderer` re-invoke `onUpdate` on
   * `DirtyFlags.viewport`, so `syncText` sees the new viewport scale and can
   * compare its bucket to the previous one — bucket-change → recompute,
   * bucket-stable smooth zoom → cache hit, no work.
   */
  override isViewportScaleDependent(): boolean {
    return true;
  }

  protected onCreate(): void {
    this.syncText();
  }

  protected onUpdate(): void {
    this.syncText();
    // If the previous build skipped any runs because their fonts weren't
    // registered yet, force a retry — the engine's markAll-on-font-load
    // brought us here so the font may have arrived since. Cleared by a
    // clean build that doesn't skip anything.
    if (this.hasMissingFontRuns) this.dirty = true;
    if (this.dirty) {
      // Guard against unhandled rejection so a single bad node doesn't crash
      // the engine's rAF loop. `recompute()` itself catches and logs internal
      // failures (preserving `dirty` so the next frame retries); this is the
      // belt-and-braces wrapper for anything that escapes — e.g. async stack
      // unwinds, observer-triggered races. Logging includes the node id so
      // the failing shape is identifiable in production telemetry.
      void this.recompute().catch((err: unknown) => {
        console.error(
          `[TextShape] recompute() rejected for node ${this.node.id}:`,
          err,
        );
      });
    }
  }

  protected onDestroy(): void {
    this.destroyed = true;
    if (this.currentDoc) {
      this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = null;
    }
    this.destroyAllSprites();
  }

  /**
   * Returns the latest `LayoutResult` and its source `Y.XmlFragment` for
   * editor / caret / selection consumers. Stable shape — same contract as
   * the previous PIXI.Text-based TextShape; consumers (TextEditOverlayRenderer,
   * mapPMPosToLayout, screenPosToPMPos, TextAutoResizeSystem) need no change.
   */
  getLayoutSnapshot(): { layout: LayoutResult; fragment: Y.XmlFragment } | null {
    if (!this.layoutCache || !this.currentDoc) return null;
    return { layout: this.layoutCache, fragment: this.currentDoc };
  }

  private markDirty(): void {
    this.dirty = true;
    this.context.requestRender();
  }

  private syncText(): void {
    if (!hasComponent(this.node, 'text')) return;
    const text = this.node.components.text;

    // Floor viewportScale at a tiny positive number so transient `scale=0`
    // states during init / resize don't poison the bucket. Without this,
    // the first frame could rasterize every glyph at MIN_BUCKET and paint
    // a blurry pass before the real scale arrives one frame later.
    const rawScale = this.context.state.getViewport().scale;
    const viewportScale = rawScale > 0 ? rawScale : 1;
    const newState: TextState = {
      doc: text.doc,
      autoResize: text.autoResize,
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      boxWidth: this.node.components.transform.width,
      boxHeight: this.node.components.transform.height,
      maxLines: text.maxLines,
      scaleBucket: viewportScaleBucketFor(viewportScale),
    };

    if (text.doc !== this.currentDoc) {
      if (this.currentDoc) this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = text.doc;
      this.currentDoc.observeDeep(this.observer);
      this.dirty = true;
    } else if (
      !this.currentState ||
      newState.autoResize !== this.currentState.autoResize ||
      newState.verticalAlign !== this.currentState.verticalAlign ||
      newState.textTruncation !== this.currentState.textTruncation ||
      newState.boxWidth !== this.currentState.boxWidth ||
      newState.boxHeight !== this.currentState.boxHeight ||
      newState.maxLines !== this.currentState.maxLines ||
      newState.scaleBucket !== this.currentState.scaleBucket
    ) {
      this.dirty = true;
    }

    this.currentState = newState;
  }

  /**
   * Recompute layout + sprites. Async so we can await CanvasKit + atlas allocs.
   *
   * Concurrency: `recomputeToken` increments on every entry. If a newer call
   * begins before this one finishes, the in-flight one's results are dropped
   * (we'd otherwise overwrite fresher state with stale sprites). The
   * `destroyed` flag also short-circuits after teardown.
   */
  private async recompute(): Promise<void> {
    if (!this.currentDoc || !this.currentState) return;
    if (this.destroyed) return;

    const myToken = ++this.recomputeToken;

    const options: LayoutOptions = {
      boxWidth: this.currentState.boxWidth,
      boxHeight: this.currentState.boxHeight,
      autoResize: this.currentState.autoResize,
      verticalAlign: this.currentState.verticalAlign,
      textTruncation: this.currentState.textTruncation,
      maxLines: this.currentState.maxLines,
    };

    // Step 1 — layout (sync, the snapshot's source of truth). Wrapped in
    // try/catch because the layout snapshot powers caret/selection/auto-
    // resize systems — even if sprite building blows up downstream, those
    // consumers still need an up-to-date snapshot. We commit `layoutCache`
    // immediately and clear `dirty` so the next observer tick doesn't
    // retry the same broken pass on every frame; the sprite-side error is
    // surfaced via console.error with the node id.
    let layout: LayoutResult;
    try {
      layout = layoutTextDoc(this.currentDoc, options);
    } catch (err) {
      console.error(
        `[TextShape] layoutTextDoc failed for node ${this.node.id}:`,
        err,
      );
      // No snapshot — caret/selection/auto-resize will see stale data, but
      // the engine doesn't crash. Leave `dirty=true` so a future edit
      // retries. Returning here is the safest fallback because the rest of
      // the pipeline requires a valid layout.
      return;
    }
    this.layoutCache = layout;
    this.dirty = false;

    try {
      await this.buildSprites(layout, myToken);
    } catch (err) {
      console.error(
        `[TextShape] sprite build failed for node ${this.node.id}:`,
        err,
      );
      // Snapshot is still valid (overlay consumers work). Leave sprite state
      // as it was — we don't want to clobber a previously-good paint with
      // partial output from a failed pass.
    }
  }

  /**
   * Build per-glyph `PIXI.Sprite` instances for the laid-out paragraph.
   *
   * Walk the layout in line / run / glyph order, allocate each glyph's atlas
   * tile, then construct a Sprite whose Texture frames just that tile inside
   * the shared atlas TextureSource. PixiJS batches sprites sharing the same
   * TextureSource automatically, so a paragraph spilling onto multiple atlas
   * pages becomes one batch per page rather than one draw call per glyph.
   *
   * Coordinates are node-local: PixiJS layers world + projection transforms
   * on top via the standard Sprite shader.
   */
  private async buildSprites(layout: LayoutResult, myToken: number): Promise<void> {
    if (!this.currentState) return;

    const atlas = this.context.getPlugin<TextAtlasService>('text-atlas');
    if (!atlas) {
      // Atlas service not wired — still paint decorations + list prefixes so
      // partial UI shows up. Glyphs themselves can't render without the atlas.
      this.clearSprites();
      const overlay = this.buildOverlay(layout, this.currentState.boxWidth);
      this.textContainer.addChild(overlay);
      this.currentSprites.push(overlay);
      return;
    }

    const boxWidth = this.currentState.boxWidth;
    const sprites: PIXI.Sprite[] = [];
    // Snapshot the viewport scale once at the top of buildSprites so every
    // glyph in this paragraph uses the same effective size — otherwise a
    // viewport change mid-build could mix tiles from two different buckets
    // in the same paragraph. The caller's `scaleBucket` dirty check
    // guarantees we get re-invoked on the next bucket cross. Same defensive
    // floor as syncText — transient zero-scale must not poison the bucket.
    const rawScale = this.context.state.getViewport().scale;
    const viewportScale = rawScale > 0 ? rawScale : 1;
    // Cleared to false at the start of each pass; set to true when we skip
    // a run for missing fonts. The post-loop assignment to
    // `this.hasMissingFontRuns` controls whether `onUpdate` keeps forcing
    // recompute until the font load resolves.
    let missingFontInThisPass = false;

    for (let lineIdx = 0; lineIdx < layout.lines.length; lineIdx++) {
      if (myToken !== this.recomputeToken || this.destroyed) {
        // Preempted — drop any sprites we built so far so we don't leak GPU
        // resources. They were never attached to the scene graph.
        for (const s of sprites) s.destroy();
        return;
      }

      const line = layout.lines[lineIdx]!;
      const lineRect = logicalToPhysical({
        inlineStart: lineStartX(line, boxWidth),
        blockStart: line.blockStart,
        inlineSize: line.inlineSize,
        blockSize: line.blockSize,
        writingMode: layout.writingMode,
        containerInlineSize: boxWidth,
      });

      // Justify-slack distribution mirrors the overlay/decoration logic —
      // split evenly between (runs.length - 1) gaps. Single-run lines get
      // no slack to distribute.
      const slackPerGap =
        line.justifySlack > 0 && line.runs.length > 1
          ? line.justifySlack / (line.runs.length - 1)
          : 0;

      let runStartX = lineRect.x;
      const baselineY = lineRect.y + line.baseline;

      for (let runIdx = 0; runIdx < line.runs.length; runIdx++) {
        const run = line.runs[runIdx]!;
        const italic = run.fontStyle === 'italic';

        // Resolve the registered Skia face BEFORE we shape — shapeRunWithSkia
        // is non-trivial CanvasKit work (ParagraphBuilder + layout + glyph
        // walk). If the family isn't registered we skip the run entirely;
        // doing the registry check first avoids wasting that shape work on
        // a run we're going to paint blank anyway. Same entry then powers
        // both the atlas-key fontHash and the rasterizer Typeface, keeping
        // them in lockstep (atlas cache hit vs outline mismatch class of bug).
        const entry = getNearestRegistered(run.fontFamily, run.fontWeight, italic);
        if (!entry) {
          // Family not registered yet. Two paths:
          //   1) Family lives in the loader's manifest → kick off the
          //      lazy fetch; the atlas service's onFontLoaded callback
          //      marks the engine dirty + requests a render once the
          //      binary lands, which retriggers this recompute and hits
          //      the now-registered entry.
          //   2) Family is unknown to the manifest (bundled-only setups
          //      and old docs that referenced a custom font we no
          //      longer ship) → `requestFont` is a no-op; the run stays
          //      blank, matching the pre-lazy behavior. We deliberately
          //      do NOT fall back to the first registered family
          //      because that paints "Helvetica" content with Inter
          //      outlines, and the atlas would cache the wrong key.
          atlas.requestFont(run.fontFamily, run.fontWeight, italic);
          missingFontInThisPass = true;
          runStartX += run.inlineSize;
          if (runIdx < line.runs.length - 1) runStartX += slackPerGap;
          continue;
        }

        const shape = await shapeRunWithSkia(run);
        if (myToken !== this.recomputeToken || this.destroyed) {
          for (const s of sprites) s.destroy();
          return;
        }
        const atlasFontHash = entry.hash;
        // Rasterize at the EFFECTIVE screen pixel size (logical × viewport),
        // snapped to the exponential ladder so smooth zoom doesn't thrash
        // the atlas. At zoom 2× a 16px font rasterizes at ~30px bucket so
        // the on-screen 32-px-tall glyph samples from a 30-px texture =
        // ~1:1 = SHARP. At zoom 0.5× the bucket lands at ~7px = subsampled
        // = still sharp. The bucket cap (512) bounds atlas page pressure
        // at extreme zooms.
        const sizeBucket = sizeBucketFor(run.fontSize, viewportScale);
        // `scaleFactor` compensates the per-sprite display size so the
        // texture (sized to the EFFECTIVE bucket in pixels) renders at
        // LOGICAL world units. Math: sprite.scale = run.fontSize / bucket.
        // After the viewport's ×viewportScale on the content layer, the
        // glyph appears at `bucket × scaleFactor × viewportScale =
        // fontSize × viewportScale` screen px — exactly the Figma-model
        // "logical font size × zoom" visible size, with a texture pixel
        // count matching the screen pixel count (no upsampling blur).
        const scaleFactor = run.fontSize / sizeBucket;
        // Variable-font wght axis. The bundled Inter binaries expose a `wght`
        // axis so a single TTF covers every numeric weight — the rasterizer
        // applies `Font.setVariations({ wght })` to instance the requested
        // weight at glyph rasterization time. We thread the same value into
        // BOTH the atlas key (via `encodeAxes`) and `rasterize.axes` so the
        // cache key and the rasterized outlines stay in lockstep — different
        // weights land in distinct atlas tiles, identical weights share one.
        const axes: Record<string, number> = { wght: run.fontWeight };
        const axesKey = encodeAxes(axes);
        const colorTint = parseColorToTint(run.color);

        let glyphPen = runStartX;
        for (let g = 0; g < shape.glyphIds.length; g++) {
          if (myToken !== this.recomputeToken || this.destroyed) {
            for (const s of sprites) s.destroy();
            return;
          }
          const glyphId = shape.glyphIds[g]!;
          const advanceX = shape.advancesX[g] ?? 0;

          const alloc = await atlas.getOrAllocGlyph({
            fontHash: atlasFontHash,
            sizeBucket,
            weight: run.fontWeight,
            glyphId,
            axes: axesKey,
            // TODO(subpixel): atlas + rasterizer support 3 bins (0, 1/3, 2/3 px).
            // Enabling produces subpixel-positioned glyphs (sharper kerning at
            // small sizes) at the cost of 3x atlas tile count per glyph. Defer
            // until atlas pressure is measured on real workloads or until
            // quality complaints surface.
            subpixelBin: 0,
            rasterize: {
              // Same `entry` powers both the atlas hash and the rasterizer
              // typeface — guarantees the outlines on disk match the hash
              // keying this atlas entry.
              typeface: entry.typeface,
              // Rasterize at the effective screen bucket so the resulting
              // tile has the pixel count needed for crisp 1:1 sampling at
              // the current zoom. Matches the `sizeBucket` we keyed above.
              sizePx: sizeBucket,
              italic,
              weight: run.fontWeight,
              axes,
              color: run.color,
              isColorGlyph: false,
            },
          });
          if (myToken !== this.recomputeToken || this.destroyed) {
            for (const s of sprites) s.destroy();
            return;
          }
          if (alloc) {
            // Pull the cached Texture wrapper. Reuses one `PIXI.Texture`
            // instance per atlas key across the process — without this cache,
            // 5000 glyphs per keystroke would allocate 5000 disposable
            // wrappers. PixiJS still batches sprites sharing a TextureSource.
            const texture = atlas.getTextureForGlyph(alloc.key, alloc.location);
            if (texture) {
              const sprite = new PIXI.Sprite(texture);
              // Display the bucket-sized texture at logical world units so the
              // viewport's ×viewportScale produces the correct Figma-model
              // screen size (logical × viewport) with 1:1 texture-to-screen
              // sampling. See `scaleFactor` comment above for the math.
              sprite.scale.set(scaleFactor);
              // Pen origin → tile top-left in LOGICAL world units. The
              // rasterizer-reported `tileOriginX/Y` come back in bucket
              // pixels, so we down-scale by `scaleFactor` (= logical/bucket)
              // to land the glyph's pen origin exactly at the layout's
              // logical-coord `glyphPen` / `baselineY`.
              sprite.x = glyphPen - alloc.tileOriginX * scaleFactor;
              sprite.y = baselineY - alloc.tileOriginY * scaleFactor;
              // Atlas tiles carry alpha replicated into RGB (R8 source
              // expanded at upload time). Tinting then multiplies the run
              // color into the white-with-alpha-mask, producing a properly
              // colored glyph. Sprite tint is RGB-only — alpha rides on
              // `sprite.alpha` so rgba(..., 0.5) text renders semi-transparent.
              sprite.tint = colorTint.tint;
              sprite.alpha = colorTint.alpha;
              sprites.push(sprite);
            }
          }
          glyphPen += advanceX;
        }

        runStartX += run.inlineSize;
        if (runIdx < line.runs.length - 1) runStartX += slackPerGap;
      }
    }

    if (myToken !== this.recomputeToken || this.destroyed) {
      for (const s of sprites) s.destroy();
      return;
    }

    // Flush page-dirty marks accumulated during glyph upload — one
    // `source.update()` per touched page rather than per-tile. PixiJS still
    // re-uploads the whole page once on next bind; the batching avoids the
    // wasted bookkeeping on every mark.
    atlas.flushDirtyPages();

    this.clearSprites();
    for (const sprite of sprites) {
      this.textContainer.addChild(sprite);
      this.currentSprites.push(sprite);
    }
    // Decorations + list prefixes draw on TOP of glyphs in the same container.
    const overlay = this.buildOverlay(layout, this.currentState.boxWidth);
    this.textContainer.addChild(overlay);
    this.currentSprites.push(overlay);

    // Latch the missing-font state for the next `onUpdate`. If a font lazy-
    // loaded since the previous pass, this pass finishes without skips and
    // the flag clears — onUpdate stops force-dirtying.
    this.hasMissingFontRuns = missingFontInThisPass;

    // recompute is async — by the time sprites are added, the rAF tick that
    // triggered recompute may have already finished its render pass. Without
    // an explicit render request the sprites sit in the scene graph but no
    // draw call fires until the next dirty input. Force a render here so the
    // glyphs paint on the very next frame.
    this.context.requestRender();
  }

  /**
   * Build a container with non-glyph overlays — text decorations (underline,
   * strike, underline-strike) and list-prefix glyphs (bullets, numbers).
   * These render via legacy PIXI primitives (Graphics + Text) because they're
   * fixed glyph counts per line and don't justify Skia/atlas/sprite complexity.
   *
   * Math mirrors the main glyph pipeline exactly: same `logicalToPhysical`
   * line rect, same justify-slack distribution between runs.
   */
  private buildOverlay(layout: LayoutResult, boxWidth: number): PIXI.Container {
    const container = new PIXI.Container();

    for (const line of layout.lines) {
      const lineRect = logicalToPhysical({
        inlineStart: lineStartX(line, boxWidth),
        blockStart: line.blockStart,
        inlineSize: line.inlineSize,
        blockSize: line.blockSize,
        writingMode: layout.writingMode,
        containerInlineSize: boxWidth,
      });
      const lineY = lineRect.y;

      // List prefix sits at the listIndent edge (x=0, left of any
      // paragraphIndent / justify offset). It hangs from the left margin
      // regardless of the line's textAlign.
      if (line.listPrefix) {
        const prefixText = new PIXI.Text({
          text: line.listPrefix.glyph,
          style: { fontSize: line.blockSize * 0.7, fill: 0x000000 },
        });
        prefixText.x = 0;
        prefixText.y = lineY;
        container.addChild(prefixText);
      }

      // Distribute justify slack between runs evenly: split the slack across
      // (runs.length - 1) gaps so the first run starts flush and subsequent
      // runs are nudged right. Single-run lines get no slack to distribute.
      const slackPerGap =
        line.justifySlack > 0 && line.runs.length > 1
          ? line.justifySlack / (line.runs.length - 1)
          : 0;

      let runX = lineRect.x;
      for (let i = 0; i < line.runs.length; i++) {
        const run = line.runs[i]!;
        const italic = run.fontStyle === 'italic';
        const entry = getNearestRegistered(run.fontFamily, run.fontWeight, italic);
        if (!entry) {
          // Font not registered yet — glyphs are skipped in `buildSprites`. Skip
          // decoration too to avoid floating underlines with no text above them.
          runX += run.inlineSize;
          if (i < line.runs.length - 1) runX += slackPerGap;
          continue;
        }
        if (run.textDecoration === 'underline' || run.textDecoration === 'underline-strike') {
          drawDecoration(container, run, runX, lineY, 'underline');
        }
        if (run.textDecoration === 'strike' || run.textDecoration === 'underline-strike') {
          drawDecoration(container, run, runX, lineY, 'strike');
        }
        runX += run.inlineSize;
        if (i < line.runs.length - 1) runX += slackPerGap;
      }
    }

    return container;
  }

  /**
   * Detach + destroy every Sprite / overlay container currently in
   * `currentSprites`, then empty the array. Also sweeps any defensive
   * leftover children that may have accumulated outside the tracked array
   * (e.g. from a previous destroy/recreate cycle).
   */
  private clearSprites(): void {
    this.destroyAllSprites();
    // Defensive: also remove any other children that may have accumulated
    // (mostly relevant after a destroy/recreate cycle).
    const remaining = this.textContainer.removeChildren();
    for (const child of remaining) {
      // `destroyAllSprites` may have already destroyed any tracked sprites that
      // were still attached; skip them to avoid PIXI v8's double-destroy throw.
      if (child.destroyed) continue;
      try {
        child.destroy();
      } catch {
        // Already destroyed.
      }
    }
  }

  /** Detach + destroy every Sprite in `currentSprites`, then empty the array. */
  private destroyAllSprites(): void {
    for (const sprite of this.currentSprites) {
      try {
        this.textContainer.removeChild(sprite);
      } catch {
        // Already detached.
      }
      try {
        sprite.destroy();
      } catch {
        // Already destroyed.
      }
    }
    this.currentSprites = [];
  }
}

/**
 * Render a single decoration line (underline or strike-through). Sub-marks
 * (offset/thickness/color/style) fall back to sensible defaults when null —
 * v1 doesn't implement dashed / wavy / dotted patterns, just solid lines.
 */
function drawDecoration(
  parent: PIXI.Container,
  run: LayoutRun,
  x: number,
  y: number,
  kind: 'underline' | 'strike',
): void {
  const thickness = run.textDecorationThickness ?? 1;
  const color = run.textDecorationColor ?? run.color;
  const offset = run.textDecorationOffset ?? run.fontSize * 0.1;
  const lineY = kind === 'underline' ? y + run.blockSize - offset : y + run.blockSize * 0.5;
  const g = new PIXI.Graphics();
  g.moveTo(x, lineY)
    .lineTo(x + run.inlineSize, lineY)
    .stroke({ color, width: thickness });
  parent.addChild(g);
}
