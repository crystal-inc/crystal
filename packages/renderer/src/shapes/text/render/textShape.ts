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
 * Resolution-independent text rendering — INVESTIGATED 2026-05-24, DEFERRED
 * until the future WebGPU migration. The target end-state on WebGPU is
 * GPU vector triangulation (the approach comparable design tools use for
 * sharp-at-any-zoom text), which only becomes practical with WebGPU's
 * compute shaders + WGSL primitives. Trying to deliver the same quality
 * on WebGL2 today means picking among compromised options:
 *   - PIXI.Graphics from glyph outlines: PR #4658 confirms PixiJS
 *     tessellates at scale=1 only, so paths upscale as faceted polygons
 *     at extreme zoom — fails the quality goal.
 *   - Bespoke MSDF + custom GLSL shader: ~1-2 weeks, fixes a slight
 *     bilinear softness invisible in 99% of normal-zoom workflows.
 *   - Loop-Blinn-style coverage shader on WebGL2: feasible but bespoke
 *     and the GLSL gets thrown out during the WebGPU migration.
 * Decision: stay on bitmap atlas + 1024-px bucket cap (covers ~6400%
 * zoom sharp for 16px text, ~2500% for 40px headings — beyond that
 * slight bilinear softness). Tools that ship WebGPU rendering keep
 * WebGL as a runtime fallback (dual-renderer day-1, devices auto-
 * blocklisted by fallback frequency), so this bitmap-atlas stack stays
 * load-bearing even after the WebGPU migration — the migration unlocks
 * vector text on the WebGPU path, while this code keeps serving WebGL
 * fallback users.
 *
 * For real next-gen GPU text, that's a post-Vello concern.
 *
 * STAGE C CUTOVER NOTE (2026-05-24):
 * SDF/MSDF is now the canonical path for all loaded fonts. The bitmap path
 * below is preserved as a FIRST-PAINT STAND-IN: when a font is requested but
 * its dynamic SDF hasn't generated yet, the bitmap path renders immediately
 * (typically ~100-500ms before the SDF replaces it on the next recompute).
 *
 * Removal of the bitmap path entirely is deferred to a later cleanup pass
 * (estimated 2-3 days). At that time:
 *   - TextAtlasService + SkiaRasterizer can be deleted (~1500 lines).
 *   - sizeBucketFor, MAX_BUCKET_PX, FALLBACK_BUCKET_PX, INTEGER_SNAP_BELOW_PX
 *     become unused.
 *   - CanvasKit dependency stays for shaping (ParagraphBuilder).
 *
 * Until cleanup, the per-run dispatch in buildSprites checks `hasMsdfFont`
 * first; everything else flows through the legacy bitmap loop unchanged.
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
import { hasMsdfFont, buildBitmapTextForRun } from '../msdf';
import { shapeRunWithSkia } from './skiaRunShape';
import { segmentRunBySubset } from './runSegmenter';
import type { TextAtlasService } from './TextAtlasService';
import {
  sizeBucketFor,
  viewportScaleBucketFor,
  encodeAxes,
  parseColorToTint,
  FALLBACK_BUCKET_PX,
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
   * Text scales visually with the canvas like every other primitive:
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

  /**
   * Returns the viewport scale to feed into bucket math.
   *
   * Multiplies the user-visible CSS-pixel viewport scale by the PixiJS
   * renderer's device-pixel resolution (typically `window.devicePixelRatio`
   * — 2 on Retina). The atlas tile is sampled in the renderer's TARGET
   * pixel space, not CSS pixel space — without the DPR factor, a 16px
   * font at 100% zoom on a Retina display rasterizes a ~15-px tile that
   * GPU then BILINEAR-UPSAMPLES to 32 device pixels (2× magnify → blur).
   * Folding DPR into the effective scale upfront makes the bucket land
   * at ~32 device px → 1:1 device sampling → crisp.
   *
   * Also floors at a tiny positive number so transient `scale=0` states
   * during init / resize don't poison the bucket — the first frame would
   * otherwise rasterize every glyph at MIN_BUCKET and paint a blurry
   * pass before the real scale arrives one frame later.
   */
  private effectiveViewportScale(): number {
    const rawScale = this.context.state.getViewport().scale;
    const cssScale = rawScale > 0 ? rawScale : 1;
    const dpr = this.context.app.renderer.resolution || 1;
    return cssScale * dpr;
  }

  private syncText(): void {
    if (!hasComponent(this.node, 'text')) return;
    const text = this.node.components.text;

    const viewportScale = this.effectiveViewportScale();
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
    const sprites: PIXI.Container[] = [];
    // Snapshot the viewport scale once at the top of buildSprites so every
    // glyph in this paragraph uses the same effective size — otherwise a
    // viewport change mid-build could mix tiles from two different buckets
    // in the same paragraph. The caller's `scaleBucket` dirty check
    // guarantees we get re-invoked on the next bucket cross.
    //
    // `effectiveViewportScale()` folds DPR into the scale so buckets land
    // in the renderer's device-pixel space — see the helper's docstring.
    const viewportScale = this.effectiveViewportScale();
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

        // Per-run MSDF dispatch. If a static MSDF font is registered for this
        // (family, weight, italic) triple, render the run as a single
        // BitmapText via PixiJS's native SDF text pipeline — sharp at any
        // zoom, zero rasterization lag, no atlas page pressure. Other runs
        // continue through the per-glyph Sprite pipeline below (unchanged).
        if (hasMsdfFont(run.fontFamily, run.fontWeight, italic)) {
          const bt = buildBitmapTextForRun(run, { x: runStartX, y: baselineY });
          if (bt) {
            sprites.push(bt);
            runStartX += run.inlineSize;
            if (runIdx < line.runs.length - 1) runStartX += slackPerGap;
            continue;
          }
          // bt === null means race condition between MSDF registration and
          // this dispatch — defensively fall through to bitmap path.
        }

        // Resolve the registered family BEFORE shaping — when the family
        // isn't registered at all we skip the run entirely (no point doing
        // CanvasKit work on a paragraph we're going to paint blank). The
        // `getNearestRegistered` lookup picks the canonical (no subsetTag)
        // entry of the slot, which is the "is this family registered?"
        // sentinel; the per-codepoint typeface picking happens below via
        // `segmentRunBySubset`.
        const canonicalEntry = getNearestRegistered(
          run.fontFamily,
          run.fontWeight,
          italic,
        );
        if (!canonicalEntry) {
          // Family not registered yet — kick off lazy fetch, mark
          // hasMissingFontRuns so onUpdate retries when the load lands.
          atlas.requestFont(run.fontFamily, run.fontWeight, italic);
          missingFontInThisPass = true;
          runStartX += run.inlineSize;
          if (runIdx < line.runs.length - 1) runStartX += slackPerGap;
          continue;
        }

        // Split the run's text into codepoint-aware segments — one per
        // subset whose `unicodeRanges` cover the codepoint. Polish 'ą'
        // (U+0105) segments against the latin-ext typeface, ASCII against
        // canonical. Each segment shapes with its specific typeface and
        // atlas-keys with that typeface's hash — no cross-subset glyph-ID
        // collisions. The `onUncovered` callback fires for any codepoint
        // no loaded subset covers (Cyrillic / Greek / Vietnamese / Thai /
        // CJK / RTL) so the atlas service can lazy-fetch the matching
        // subset and retry on the next paint via onFontLoaded → markAll.
        const segments = segmentRunBySubset(
          run.text,
          run.fontFamily,
          run.fontWeight,
          italic,
          (family, weight, isItalic, codepoint) => {
            atlas.requestSubsetForCodepoint(family, weight, isItalic, codepoint);
            // The lazy-fetch won't satisfy this paint — flag for retry on
            // the next onUpdate that fires when the binary lands.
            missingFontInThisPass = true;
          },
        );

        // Rasterize at the EFFECTIVE screen pixel size (logical × viewport),
        // snapped to the exponential ladder so smooth zoom doesn't thrash
        // the atlas. `scaleFactor` then maps the bucket-sized texture back
        // to logical world units so the "scales-with-zoom-and-
        // stays-sharp" math works (see commit history for the derivation).
        const sizeBucket = sizeBucketFor(run.fontSize, viewportScale);
        const scaleFactor = run.fontSize / sizeBucket;
        // Variable-font wght axis. Threaded into BOTH the atlas key (via
        // `encodeAxes`) and `rasterize.axes` so identical weights share an
        // atlas tile and different weights land in distinct ones.
        const axes: Record<string, number> = { wght: run.fontWeight };
        const axesKey = encodeAxes(axes);
        const colorTint = parseColorToTint(run.color);

        let glyphPen = runStartX;
        for (const segment of segments) {
          // Per-segment shape uses the override path so Skia targets exactly
          // this subset's typeface — the returned glyph IDs are scoped to
          // it, and the atlas keys with `segment.entry.hash` so eviction
          // recovery re-rasterizes from the right binary.
          //
          // The override carries the EFFECTIVE `(weight, italic)` pair the
          // rasterizer below will use — `run.fontWeight` for `wght` axis,
          // `italic` derived from `run.fontStyle`. The shaper must see the
          // SAME values or Skia's VF axis / synthetic-transform behavior
          // would diverge between shape (glyph IDs + advances) and raster
          // (atlas pixels), producing visible glyph-id/advance mismatches
          // when a segment.entry resolved to a face whose registered
          // (weight, italic) differs from what the run requested (CJK
          // system fallback or CSS Fonts L4 weight-walk fallback).
          const shape = await shapeRunWithSkia(
            { ...run, text: segment.text },
            {
              buffer: segment.entry.buffer,
              alias: segment.alias,
              weight: run.fontWeight,
              italic,
            },
          );
          if (myToken !== this.recomputeToken || this.destroyed) {
            for (const s of sprites) s.destroy();
            return;
          }

          for (let g = 0; g < shape.glyphIds.length; g++) {
            if (myToken !== this.recomputeToken || this.destroyed) {
              for (const s of sprites) s.destroy();
              return;
            }
            const glyphId = shape.glyphIds[g]!;
            const advanceX = shape.advancesX[g] ?? 0;

            // Primary allocation at the run's selected bucket. May return
            // null when the rasterized tile (bucket + 2 px padding) exceeds
            // a single atlas page — happens at extreme zoom for tall /
            // accented glyphs whose bounds reach beyond the em-box. We
            // never let that drop the glyph silently.
            let alloc = await atlas.getOrAllocGlyph({
              fontHash: segment.entry.hash,
              sizeBucket,
              weight: run.fontWeight,
              glyphId,
              axes: axesKey,
              subpixelBin: 0,
              rasterize: {
                typeface: segment.entry.typeface,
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
            // Per-glyph scaleFactor — usually equals the run's scaleFactor,
            // overridden only when the fallback path below kicks in.
            let glyphScaleFactor = scaleFactor;
            if (!alloc && sizeBucket > FALLBACK_BUCKET_PX) {
              // Fallback: retry at FALLBACK_BUCKET_PX (= the previous stable
              // cap; known safe for every Inter glyph and any reasonable
              // future font). The single fallback glyph renders slightly
              // softer than its run-mates rather than disappearing.
              alloc = await atlas.getOrAllocGlyph({
                fontHash: segment.entry.hash,
                sizeBucket: FALLBACK_BUCKET_PX,
                weight: run.fontWeight,
                glyphId,
                axes: axesKey,
                subpixelBin: 0,
                rasterize: {
                  typeface: segment.entry.typeface,
                  sizePx: FALLBACK_BUCKET_PX,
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
              glyphScaleFactor = run.fontSize / FALLBACK_BUCKET_PX;
            }
            if (alloc) {
              const texture = atlas.getTextureForGlyph(alloc.key, alloc.location);
              if (texture) {
                const sprite = new PIXI.Sprite(texture);
                sprite.scale.set(glyphScaleFactor);
                sprite.x = glyphPen - alloc.tileOriginX * glyphScaleFactor;
                sprite.y = baselineY - alloc.tileOriginY * glyphScaleFactor;
                sprite.tint = colorTint.tint;
                sprite.alpha = colorTint.alpha;
                // Snap glyph origin to nearest target-canvas pixel inside the
                // batcher vertex shader (PixiJS v8 `roundPixelsBit`). Without
                // this, `sprite.x` / `sprite.y` carry sub-texel offsets that
                // make WebGL's bilinear filter blur 1:1-sampled glyph atlas
                // tiles — the dominant "washed-out at small sizes" cause for
                // any Sprite-per-glyph pipeline. Snap happens post-projection
                // in target-pixel space so viewport scale lands cleanly: a
                // 0.5× zoom-out still snaps to whole screen pixels.
                //
                // Trade-off: glyph advances no longer accumulate sub-pixel
                // precision — kerning can shift by ±1 screen px between zoom
                // levels. The atlas's 3-bin subpixel-positioning machinery
                // (rasterizer offset `bin/3` keyed into atlas) was built for
                // the same fix; wiring up dynamic bin selection per glyph
                // would smooth the kerning further. Left at bin 0 for now —
                // the snap alone closes the bulk of the perceptual gap.
                sprite.roundPixels = true;
                sprites.push(sprite);
              }
            }
            glyphPen += advanceX;
          }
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
