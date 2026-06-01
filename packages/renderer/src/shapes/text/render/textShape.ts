/**
 * TextShape — MSDF / SDF + PixiJS BitmapText pipeline.
 *
 * Layout pipeline (engine-side, unchanged): `layoutTextDoc(fragment, options)`
 * produces a `LayoutResult` with lines/runs and pm-coordinates. This is the
 * authority for wrap, alignment, truncation, list prefixes, paragraph attrs.
 *
 * Rendering pipeline: for each `LayoutRun`, the dispatch checks
 * `hasMsdfFont(family, weight, italic)` and routes to `buildBitmapTextForRun`,
 * which constructs a single `PIXI.BitmapText` for the run. PixiJS's native
 * SDF shader handles uniform binding, batching, and world transform.
 *
 * MSDF coverage is always available: the static bundle ships Inter, and any
 * other registered font is fed through the dynamic SDF worker (see
 * `sdf/createDocSdfExtractor`) which lands the resulting BitmapFont in
 * `msdfFontRegistry` so `hasMsdfFont` flips true. The brief window between
 * `registerFont` and worker completion (~100-500 ms) is FOUT-style: runs whose
 * MSDF isn't ready yet produce no sprite this frame; the next recompute fires
 * when the BitmapFont registers.
 *
 * `getLayoutSnapshot()` exposes the raw `LayoutResult` for editor overlays —
 * same shape the engine-side helpers (`mapPMPosToLayout`, `screenPosToPMPos`)
 * expect.
 */
import * as PIXI from 'pixi.js';
import type * as Y from 'yjs';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../../../core/EnginePlugin';
import { BaseShape } from '../../BaseShape';
import { layoutTextDoc } from '../layout';
import type {
  AutoResizeMode,
  LayoutOptions,
  LayoutResult,
  TextTruncation,
  VerticalAlign,
} from '../types';
import {
  hasMsdfFont,
  buildBitmapTextForRun,
  onMsdfRegistered,
  buildStrokeGraphics,
  findNearestMsdfInFamily,
} from '../msdf';
import { resolveNodeTextPaint } from './resolveNodeTextPaint';
import { forEachRunPlacement, lineToPhysicalRect } from './runPlacement';
import { computeLineBaselineY, computePerFontTopY } from './baselineAlignment';
import { concatLayoutText, isLayoutFullyBaked } from './fontReadiness';
import { buildTextOverlay } from './buildTextOverlay';
import {
  collectStrokeRunPlacements,
  lookupGlyphPaths,
  lookupFontUpem,
  lookupGlyphAdvances,
} from './strokePlacement';
import { ensureBundledGlyphPaths } from './ensureBundledGlyphPaths';

interface TextState {
  doc: Y.XmlFragment;
  autoResize: AutoResizeMode;
  verticalAlign: VerticalAlign;
  textTruncation: TextTruncation;
  boxWidth: number;
  boxHeight: number;
  maxLines: number | null;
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
   * its MSDF BitmapFont wasn't registered yet. The next `onUpdate` (fired
   * when the SDF worker finishes baking and calls `markAll()`) forces a
   * re-recompute regardless of `TextState` equality. Cleared by the next
   * `buildSprites` that finishes without skips.
   */
  private hasMissingFontRuns = false;
  /**
   * Per-run snapshot of the last (family, weight, italic) tuple that
   * SUCCESSFULLY rendered at this run position. Used as the FOUT-mitigation
   * fallback in `buildSprites`: when the run's CURRENT font tuple isn't yet
   * baked into MSDF (e.g. user just picked a new font, worker mid-bake), we
   * substitute the last-good tuple so the text stays visible during the
   * ~100-500 ms bake window. When the real font lands, the next pass
   * promotes it to the new last-good and the visual swaps in.
   *
   * Indexed by absolute run index across the whole document (lines flattened
   * in order). Stable across font-only swaps because the layout's run
   * structure doesn't change when only the fontFamily mark flips; degrades
   * gracefully across content edits (length mismatch → out-of-bounds entries
   * skip the fallback, fall back to skip-render, which is the legacy behavior).
   *
   * On a cold start (first paint, no prior good state), entries are `null` →
   * no fallback available → skip-render until the real font lands. This is
   * acceptable because the very first paint after node creation defaults to
   * Inter, which is loaded at boot and bakes through the same dynamic SDF
   * pipeline as every other font (short swap window).
   */
  private lastGoodFonts: Array<{ family: string; weight: number; italic: boolean } | null> = [];
  /**
   * Atomic-font-swap hold (BUG B). `lastReadyLayout` is the most recent layout
   * that painted with EVERY run's atlas fully baked (no missing glyphs);
   * `lastReadyText` is its concatenated visible text. When the user changes
   * the font to a not-yet-baked one, the new layout would flash blank gaps and
   * flickering cross-family fallback runs for the ~100ms-2s the SDF worker
   * needs to bake the new subsets. Instead, while the new layout isn't fully
   * baked AND the visible text is unchanged (a pure restyle, not a text edit),
   * we keep repainting `lastReadyLayout` — the OLD font stays fully on screen —
   * and swap atomically the moment the new layout is completely ready.
   *
   * Only updated when we paint the NEW layout and it was fully baked. Null on a
   * cold node (no prior good paint) → no hold available, the per-run FOUT
   * fallback in `buildSprites` covers the first paint. The hold re-evaluates on
   * every `onMsdfRegistered` (bake/append) tick via the constructor listener,
   * so it self-resolves the instant coverage completes — the worker always
   * finishes (no-outline glyphs land as zero-extent entries), so readiness is
   * reliably reached. A font that fails to load entirely keeps the old paint,
   * which is a deliberate "least-bad" degradation (old text beats tofu/blank).
   */
  private lastReadyLayout: LayoutResult | null = null;
  private lastReadyText: string | null = null;
  /**
   * Last-seen references to the node's `fills` / `strokes` components.
   * Engine emits structural-sharing-friendly diffs, so a reference change
   * implies a content change. Comparing the references is enough to detect
   * a paint edit (color change, new fill added, stroke width tweaked, etc.)
   * without needing to hash the arrays themselves.
   */
  private prevFills: unknown = null;
  private prevStrokes: unknown = null;

  /**
   * Unsubscribe handle for the MSDF re-registration listener. Fires when
   * a BitmapFont is reinstalled under the same key — typically because a
   * lazy-loaded subset just arrived and the SDF prewarm rebuilt the font
   * with proper glyph coverage. The engine's `markDirty()` from the same
   * listener does NOT force this TextShape to recompute on its own (the
   * normal `onUpdate` checks `currentState` equality + `hasMissingFontRuns`,
   * and neither has changed when the re-bake just replaces tiles in an
   * existing chars dict). So we flip `this.dirty` here to guarantee a
   * fresh `buildSprites` pass that picks up the new BitmapFont reference.
   * Without this, "ż" baked as `.notdef` in the first pass would forever
   * paint as a tofu box even after latin-ext registered its real outline.
   */
  private offMsdfListener: (() => void) | null = null;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.textContainer = new PIXI.Container();
    this.container.addChild(this.textContainer);
    this.offMsdfListener = onMsdfRegistered(() => {
      this.dirty = true;
    });
  }

  protected drawShape(_g: PIXI.Graphics): void {
    // Text has no vector geometry — rendering happens via PIXI.BitmapText.
  }

  protected onCreate(): void {
    this.syncText();
    // Paint glyphs on creation — like every other shape draws in `onCreate`
    // (BaseShape.onCreate = redraw). Without this, a freshly-created TextShape
    // only sets `dirty` and waits for a later `update()` to recompute; but the
    // renderer's `syncTree` calls `update()` only on EXISTING shapes, never on a
    // just-created one. On first page load a font-load `markAll` happens to
    // supply that second pass, but a clone/duplicate whose fonts are already
    // loaded gets no such pass → the text stays blank until the node is next
    // dirtied (e.g. selected). Recomputing here closes that gap at the source.
    if (this.dirty) this.recompute();
  }

  protected onUpdate(): void {
    this.syncText();
    // If the previous build skipped any runs because their MSDF fonts
    // weren't registered yet, force a retry — the SDF worker's bake-then-
    // markAll path brought us here, so the BitmapFont may have arrived
    // since. Cleared by a clean build that doesn't skip anything.
    if (this.hasMissingFontRuns) this.dirty = true;
    if (this.dirty) {
      // Belt-and-braces wrapper — `recompute()` itself catches and logs
      // layout/build failures (preserving `dirty` so the next frame retries),
      // but a stray synchronous throw upstream would otherwise propagate into
      // the engine's rAF loop. Logging includes the node id so the failing
      // shape is identifiable in production telemetry.
      try {
        this.recompute();
      } catch (err: unknown) {
        console.error(
          `[TextShape] recompute() threw for node ${this.node.id}:`,
          err,
        );
      }
    }
  }

  protected onDestroy(): void {
    this.destroyed = true;
    // Drop the swap-hold anchor so the held LayoutResult (and its retained
    // run data) is released promptly, mirroring the explicit currentDoc /
    // offMsdfListener teardown below.
    this.lastReadyLayout = null;
    this.lastReadyText = null;
    if (this.currentDoc) {
      this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = null;
    }
    if (this.offMsdfListener) {
      this.offMsdfListener();
      this.offMsdfListener = null;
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

    const newState: TextState = {
      doc: text.doc,
      autoResize: text.autoResize,
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      boxWidth: this.node.components.transform.width,
      boxHeight: this.node.components.transform.height,
      maxLines: text.maxLines,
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
      newState.maxLines !== this.currentState.maxLines
    ) {
      this.dirty = true;
    }

    // Detect fill/stroke edits via reference identity. The engine shadow
    // rebuilder reuses unchanged component slots by reference (structural
    // sharing), so a !== here is a reliable "something inside fills/strokes
    // actually changed" signal — cheaper than hashing the arrays.
    const nextFills = this.node.components.fills;
    const nextStrokes = this.node.components.strokes;
    if (nextFills !== this.prevFills || nextStrokes !== this.prevStrokes) {
      this.dirty = true;
      this.prevFills = nextFills;
      this.prevStrokes = nextStrokes;
    }

    this.currentState = newState;
  }

  /**
   * Recompute layout + sprites.
   *
   * Concurrency: `recomputeToken` increments on every entry. If a newer call
   * begins before this one finishes, the in-flight one's results are dropped
   * (we'd otherwise overwrite fresher state with stale sprites). The
   * `destroyed` flag also short-circuits after teardown.
   */
  private recompute(): void {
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

    // Step 1 — layout (the snapshot's source of truth). Wrapped in try/catch
    // because the layout snapshot powers caret/selection/auto-resize systems
    // — even if sprite building blows up downstream, those consumers still
    // need an up-to-date snapshot. We commit `layoutCache` immediately and
    // clear `dirty` so the next observer tick doesn't retry the same broken
    // pass on every frame; the sprite-side error is surfaced via
    // console.error with the node id.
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

    // Atomic-font-swap hold (BUG B). Decide which layout to PAINT this pass:
    //   - new layout, when it can paint every glyph right now (fully baked),
    //     OR there's no prior good paint to fall back to (cold node), OR the
    //     visible text changed (a text edit — typing must show every keystroke,
    //     never freeze on the old paint);
    //   - otherwise the last fully-baked layout (the OLD font), held on screen
    //     until the new font's atlas finishes baking, then swapped atomically.
    // `layoutCache` (the editor/caret/auto-resize snapshot) tracks whatever we
    // actually paint, so overlays stay aligned with the visible glyphs.
    const newText = concatLayoutText(layout);
    const newFullyBaked = isLayoutFullyBaked(layout);
    const canHold =
      !newFullyBaked &&
      this.lastReadyLayout !== null &&
      this.lastReadyText === newText;
    const paintLayout = canHold ? this.lastReadyLayout! : layout;

    this.layoutCache = paintLayout;
    this.dirty = false;

    try {
      this.buildSprites(paintLayout, myToken);
    } catch (err) {
      console.error(
        `[TextShape] sprite build failed for node ${this.node.id}:`,
        err,
      );
      // Snapshot is still valid (overlay consumers work). Leave sprite state
      // as it was — we don't want to clobber a previously-good paint with
      // partial output from a failed pass.
      return;
    }

    if (canHold) {
      // Holding the old paint — force the next onUpdate to retry so we swap as
      // soon as the new font's bake lands (belt-and-braces: the onMsdfRegistered
      // listener also flips `dirty`, but a content/state change could clear it).
      this.hasMissingFontRuns = true;
    } else if (newFullyBaked) {
      // Painted the new layout AND it covered every glyph — this is now the
      // fully-good paint to hold against on the next font change.
      this.lastReadyLayout = layout;
      this.lastReadyText = newText;
    }
  }

  /**
   * Build PIXI.BitmapText instances for the laid-out paragraph.
   *
   * Walk the layout in line / run order. Each run with an MSDF font registered
   * for its (family, weight, italic) triple produces one `PIXI.BitmapText`;
   * runs whose MSDF isn't ready yet produce no sprite (the next onUpdate fires
   * when the SDF worker finishes baking and lands the BitmapFont).
   *
   * Coordinates are node-local: PixiJS layers world + projection transforms
   * on top via the native BitmapText / SDF shader.
   */
  private buildSprites(layout: LayoutResult, myToken: number): void {
    if (!this.currentState) return;

    const boxWidth = this.currentState.boxWidth;
    const sprites: PIXI.Container[] = [];
    // Cleared to false at the start of each pass; set to true when we skip
    // a run for missing MSDF fonts. The post-loop assignment to
    // `this.hasMissingFontRuns` controls whether `onUpdate` keeps forcing
    // recompute until the SDF worker's bake lands the BitmapFont.
    let missingFontInThisPass = false;

    // Resolve the node-level fill + stroke stack ONCE per pass. The first
    // visible solid fill overrides every run's mark color; up to 3 visible
    // solid strokes (width > 0) drive the per-glyph vector-path stroke
    // pipeline. See resolveNodeTextPaint.ts for v1 limitations (gradients
    // skipped, single fill, stroke cap of 3).
    const nodePaint = resolveNodeTextPaint(this.node);
    const fillOverride =
      nodePaint.fillTint !== null
        ? { tint: nodePaint.fillTint, alpha: nodePaint.fillAlpha }
        : null;
    const nodeStrokes = nodePaint.strokes;

    // Per-run last-good-font snapshot for THIS pass. Built up as we walk the
    // layout so the next pass's FOUT-mitigation fallback has a fresh
    // reference. Promoted to `this.lastGoodFonts` at the end of the pass —
    // only if we got past the preempt + destroy short-circuit.
    const nextLastGoodFonts: Array<{ family: string; weight: number; italic: boolean } | null> = [];
    let absoluteRunIdx = 0;

    for (let lineIdx = 0; lineIdx < layout.lines.length; lineIdx++) {
      if (myToken !== this.recomputeToken || this.destroyed) {
        // Preempted — drop any sprites we built so far so we don't leak GPU
        // resources. They were never attached to the scene graph.
        for (const s of sprites) s.destroy();
        return;
      }

      const line = layout.lines[lineIdx]!;
      const lineRect = lineToPhysicalRect(line, layout, boxWidth);

      // `PIXI.BitmapText` positions glyphs relative to `bt.y` using the
      // BitmapFont's internal `baseLineOffset + lineHeight * N` cadence
      // (where N is the line index inside that single BitmapText). One run
      // = one single-line BitmapText, so we pass the LINE TOP — PixiJS
      // then places the baseline below it according to the font's own
      // metrics. Passing the layout-computed baseline here would push
      // every glyph down by ~`baseLineOffset * scale`; see
      // `RunPlacement.y` doc for the full derivation.
      //
      // BUT: with cross-family fallback (Tier 2), a single line can now
      // contain runs in DIFFERENT fonts, each with its own baseLineOffset.
      // Passing `lineTopY` to every run would make each font's baseline
      // land at `lineTopY + fontN.baseLineOffset * scale` — different per
      // font → visually misaligned baselines (fallback glyphs sit lower
      // or higher than primary). Fix: pick the LINE's reference baseline
      // (using the first run's font as the canonical anchor for
      // back-compat with single-font lines), then per-run shift `bt.y`
      // so each font's own baseline lands at the SAME y. See the
      // `computePerFontTopY` call below.
      const lineTopY = lineRect.y;
      const lineBaselineRefY = computeLineBaselineY(line, lineTopY);

      forEachRunPlacement(line, lineRect.x, (run, runStartX) => {
        const italic = run.fontStyle === 'italic';
        const currentAbsRunIdx = absoluteRunIdx++;

        // Per-run MSDF dispatch with FOUT-mitigation fallback.
        //
        // The dispatch decides which (family, weight, italic) tuple to
        // actually render with. Four cases, tried in order:
        //   1. Run's target font IS baked → render with it (preferred).
        //   2. Target NOT baked but a `lastGoodFonts[i]` from a prior pass IS
        //      baked → render with the previous tuple as a temporary
        //      stand-in. User keeps seeing readable text during the SDF
        //      worker's ~100-500 ms bake window. The flicker on swap-in
        //      matches typical FOUT (Flash Of Unstyled Text) behavior.
        //   3. No lastGood (cold start) but ANOTHER variant of the same
        //      family IS baked → use it. Drives the "italic content shows
        //      upright Regular until italic bake lands" UX for fonts whose
        //      italic + bold-italic variants are lazy-baked (currently
        //      bundled Inter italic variants; future picker fonts too).
        //      Without this rule, cold-start italic content would go
        //      invisible for ~500ms.
        //   4. Neither — skip-render. Genuinely missing font; the next
        //      onUpdate after `onMsdfRegistered` markDirty repaints.
        //
        // `missingFontInThisPass` is set in cases 2, 3, and 4 so the next
        // `onUpdate` (fired by `onMsdfRegistered` → markDirty when the real
        // font registers) repaints, promoting the fallback to the real font.
        const realFontLoaded = hasMsdfFont(run.fontFamily, run.fontWeight, italic);
        let fontOverride: { family: string; weight: number; italic: boolean } | null = null;
        if (!realFontLoaded) {
          const prev = this.lastGoodFonts[currentAbsRunIdx];
          if (prev && hasMsdfFont(prev.family, prev.weight, prev.italic)) {
            fontOverride = prev;
          } else {
            // Cold-start path — no per-run history. Probe the family for any
            // already-baked variant and use it as a stand-in. Bold-italic
            // text on a freshly-opened doc lands on Bold (upright); italic
            // lands on Regular. Visual mismatch is brief and bounded; way
            // better UX than going invisible until the SDF bake lands.
            //
            // Ultimate fallback (BUG D): when the run's family has NO baked
            // variant at all — a paste/import of a cold non-Inter font before
            // its first bake lands — fall back to Inter, which is bundled and
            // registered at boot (Basic Latin always ready, other subsets bake
            // through the same dynamic pipeline). Inter guarantees the user
            // sees readable text immediately instead of blank space; the run
            // swaps to its real font on the next recompute once that bake
            // completes. Never leaves a covered codepoint unpainted.
            fontOverride =
              findNearestMsdfInFamily(run.fontFamily, run.fontWeight, italic) ??
              findNearestMsdfInFamily('Inter', run.fontWeight, italic);
          }
          missingFontInThisPass = true;
        }

        if (realFontLoaded || fontOverride !== null) {
          // Strokes are built AFTER the fill loop as a single composite
          // graphics-per-stroke-layer (see below) — the old 4-direction
          // ghost-BitmapText technique is gone. The fill itself is the
          // only thing we emit per-run from this branch.
          //
          // Per-font baseline alignment: pass the run's font-adjusted top
          // y, not the shared lineTopY. With cross-family fallback in
          // play, each run on a line may use a different font with a
          // different `baseLineOffset`. Passing lineTopY uniformly would
          // make every font's baseline land at a different absolute y
          // (lineTopY + font.baseLineOffset * scale, each font's offset
          // differing). The helper resolves the line's canonical baseline
          // y once, then shifts each run's bt.y so ITS baseline matches.
          const adjustedY = computePerFontTopY(
            run,
            fontOverride,
            lineBaselineRefY,
            lineTopY,
          );
          const { bt, missingCharsCount } = buildBitmapTextForRun(
            run,
            { x: runStartX, y: adjustedY },
            { tintOverride: fillOverride, fontOverride },
          );
          if (bt) {
            sprites.push(bt);
            // Per-codepoint coverage check: `hasMsdfFont` only reports
            // whether the (family, weight, italic) slot has SOMETHING
            // registered — the static Inter atlas covers Basic Latin but
            // typing `ą` lands in font.chars as a miss. Without latching
            // here, `hasMissingFontRuns` stays false and the next onUpdate
            // would skip the recompute that eventually paints the glyph.
            if (missingCharsCount > 0) missingFontInThisPass = true;
            // Promote: if the REAL font landed this pass, the run's own tuple
            // becomes the new last-good. If we rendered with the fallback,
            // preserve the prior last-good (it's still what's on screen).
            nextLastGoodFonts[currentAbsRunIdx] = realFontLoaded
              ? { family: run.fontFamily, weight: run.fontWeight, italic }
              : fontOverride;
          } else {
            // helper returned null despite the predicate — race between read
            // and registry mutation, or a cold-start fallback that failed.
            missingFontInThisPass = true;
            nextLastGoodFonts[currentAbsRunIdx] = this.lastGoodFonts[currentAbsRunIdx] ?? null;
          }
        } else {
          // Case 3: no real font, no fallback. Skip-render — text invisible
          // for this run until SDF lands. See doc above for why this is
          // exceptional in practice.
          nextLastGoodFonts[currentAbsRunIdx] = this.lastGoodFonts[currentAbsRunIdx] ?? null;
        }
      });
    }

    // Stroke layers — one PIXI.Graphics per resolved stroke, composed of every
    // glyph's vector path. Pushed AFTER the fills so they paint ON TOP (standard
    // paint-order: fill then stroke). PixiJS array order = paint order
    // (child[0] first). Forward iteration keeps spec stacking: stroke[0] just
    // above the fill, stroke[N-1] on top.
    //
    // KNOWN LIMITATION: this is a tessellated path-stroke (PixiJS `.stroke()`),
    // not a boolean offset-fill, so a center/inside band SELF-OVERLAPS inside
    // the glyph at acute junctions ('A' crossbar, 'D' corners, 'x' crossing,
    // 'y' V) and piles up. Round joins (see buildStrokeGraphics) tame the
    // convex-corner spikes but not the interior overlap — a proper fix renders
    // the stroke as a filled offset region (needs polygon offsetting).
    if (nodeStrokes.length > 0) {
      // Bundled fonts (Inter) paint fills from a static atlas with no vector
      // outlines, so populate their glyph paths on demand straight from the
      // HarfBuzz face before the lookup — keeps strokes working on Inter
      // (incl. Basic Latin) without coupling outline availability to the MSDF
      // bake. No-op for dynamic fonts + already-extracted codepoints.
      ensureBundledGlyphPaths(layout);
      const codepointToPath = lookupGlyphPaths(layout);
      // Pen advances come from the fill's BitmapFont (atlas), not the layout —
      // so the stroke sits on the fill glyph-for-glyph (incl. with letterSpacing).
      const advances = lookupGlyphAdvances(layout);
      if (codepointToPath && advances) {
        const placements = collectStrokeRunPlacements(layout, boxWidth);
        const upem = lookupFontUpem(layout);
        for (let i = 0; i < nodeStrokes.length; i++) {
          const g = buildStrokeGraphics({
            runs: placements,
            codepointToPath,
            stroke: nodeStrokes[i]!,
            upem,
            advanceForCodepoint: advances.advanceForCodepoint,
            advanceFontSize: advances.advanceFontSize,
          });
          sprites.push(g);
        }
      } else {
        // Paths not ready yet — the SDF worker hasn't committed the first
        // run's font yet (typical FOUT window between registration and
        // bake completion). Same FOUT-mitigation pattern the fill path
        // uses: latch the missing-font flag so the next `onUpdate` (fired
        // when SDF lands) retries the stroke build.
        missingFontInThisPass = true;
      }
    }

    if (myToken !== this.recomputeToken || this.destroyed) {
      for (const s of sprites) s.destroy();
      return;
    }

    // Commit the per-run last-good-font snapshot — only after the preempt /
    // destroy short-circuit clears, so a discarded mid-pass build doesn't
    // overwrite the cache with partial data.
    this.lastGoodFonts = nextLastGoodFonts;

    this.clearSprites();
    for (const sprite of sprites) {
      this.textContainer.addChild(sprite);
      this.currentSprites.push(sprite);
    }
    // Decorations + list prefixes draw on TOP of glyphs in the same container.
    // Pass the node-fill override so underlines/strikes match the painted text.
    const overlay = buildTextOverlay(layout, this.currentState.boxWidth, fillOverride);
    this.textContainer.addChild(overlay);
    this.currentSprites.push(overlay);

    this.hasMissingFontRuns = missingFontInThisPass;

    // Force a render so the just-built sprites paint on the very next frame
    // (the rAF tick that triggered recompute may already be past the render
    // step by the time we land here).
    this.context.requestRender();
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
