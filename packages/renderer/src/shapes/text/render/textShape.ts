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
import {
  hasMsdfFont,
  isStaticMsdfFont,
  buildBitmapTextForRun,
  onMsdfRegistered,
  buildStrokeGraphics,
  getStaticStrokePathBridge,
  findNearestMsdfInFamily,
  getMsdfFontFamily,
  type StrokeRunPlacement,
} from '../msdf';
import { getActiveFontStore } from '../sdf/activeFontStore';
import { getRegistered } from '../canvaskit/fontRegistry';
import { resolveNodeTextPaint } from './resolveNodeTextPaint';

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
   * Inter, which is always loaded as static MSDF (zero swap window).
   */
  private lastGoodFonts: Array<{ family: string; weight: number; italic: boolean } | null> = [];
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
  /**
   * Unsubscribe handle for the static-MSDF stroke-path bridge. Fires when
   * the bridge finishes extracting HarfBuzz paths for a static font (e.g.
   * Inter) on a stroke request — at which point `lookupGlyphPaths` will
   * find paths in the active store and the next pass paints the stroke.
   * Without this dirty flip, the bridge would populate the store but the
   * TextShape would never recompute, leaving strokes invisible on static
   * fonts.
   */
  private offPathsReadyListener: (() => void) | null = null;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.textContainer = new PIXI.Container();
    this.container.addChild(this.textContainer);
    this.offMsdfListener = onMsdfRegistered(() => {
      this.dirty = true;
    });
    const bridge = getStaticStrokePathBridge();
    if (bridge) {
      this.offPathsReadyListener = bridge.onPathsReady(() => {
        this.dirty = true;
        this.context.requestRender();
      });
    }
  }

  protected drawShape(_g: PIXI.Graphics): void {
    // Text has no vector geometry — rendering happens via PIXI.BitmapText.
  }

  protected onCreate(): void {
    this.syncText();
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
    if (this.currentDoc) {
      this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = null;
    }
    if (this.offMsdfListener) {
      this.offMsdfListener();
      this.offMsdfListener = null;
    }
    if (this.offPathsReadyListener) {
      this.offPathsReadyListener();
      this.offPathsReadyListener = null;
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
    this.layoutCache = layout;
    this.dirty = false;

    try {
      this.buildSprites(layout, myToken);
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

      for (let runIdx = 0; runIdx < line.runs.length; runIdx++) {
        const run = line.runs[runIdx]!;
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
        //      worker's ~100-500 ms bake window. The flicker on swap-in is
        //      the same as Figma's font-load behavior.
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
            fontOverride = findNearestMsdfInFamily(run.fontFamily, run.fontWeight, italic);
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
          const bt = buildBitmapTextForRun(
            run,
            { x: runStartX, y: adjustedY },
            { tintOverride: fillOverride, fontOverride },
          );
          if (bt) {
            sprites.push(bt);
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

        runStartX += run.inlineSize;
        if (runIdx < line.runs.length - 1) runStartX += slackPerGap;
      }
    }

    // Stroke layers — one PIXI.Graphics per resolved stroke, composed of
    // every glyph's vector path. Built AFTER all fill BitmapTexts have been
    // pushed and `unshift`-ed onto `sprites` so they land BEHIND the fills
    // in the final container (PixiJS array order = paint order, child[0]
    // paints first). Iterating `nodeStrokes` in REVERSE so the outermost
    // stroke (last in the spec's stack order) is unshifted last and
    // therefore ends up at sprites[0] — painted first, deepest behind the
    // glyphs. Each inward stroke layers above the previous one.
    if (nodeStrokes.length > 0) {
      const codepointToPath = this.lookupGlyphPaths(layout);
      if (codepointToPath) {
        const placements = this.collectStrokeRunPlacements(layout);
        const upem = this.lookupFontUpem(layout);
        for (let i = nodeStrokes.length - 1; i >= 0; i--) {
          const g = buildStrokeGraphics({
            runs: placements,
            codepointToPath,
            stroke: nodeStrokes[i]!,
            upem,
          });
          sprites.unshift(g);
        }
      } else {
        // Paths not ready yet — either the SDF worker hasn't committed the
        // first run's font, or this is a static-MSDF font whose paths come
        // from the async main-thread HB extractor (wired in a later task).
        // Same FOUT-mitigation pattern the fill path uses: latch the
        // missing-font flag so the next `onUpdate` (fired when SDF lands)
        // retries the stroke build.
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
    const overlay = this.buildOverlay(layout, this.currentState.boxWidth);
    this.textContainer.addChild(overlay);
    this.currentSprites.push(overlay);

    // Latch the missing-font state for the next `onUpdate`. If MSDF arrived
    // since the previous pass, this pass finishes without skips and the
    // flag clears — onUpdate stops force-dirtying.
    this.hasMissingFontRuns = missingFontInThisPass;

    // Force a render so the just-built sprites paint on the very next frame
    // (the rAF tick that triggered recompute may already be past the render
    // step by the time we land here).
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
        if (!hasMsdfFont(run.fontFamily, run.fontWeight, italic)) {
          // MSDF not registered yet — glyphs are skipped in `buildSprites`.
          // Skip decoration too to avoid floating underlines with no text above
          // them.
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
   * Look up the codepoint→path map for the first run's font.
   *
   * v1 assumes uniform font across all runs of a text node — multi-font
   * runs use the first run's font for stroke purposes. Mixed-font stroke
   * is a v2 follow-up (one stroke graphics per font subset, then composed).
   *
   * Reads through the module-level active SDF font store (wired by the
   * prewarm bootstrap). Path provenance:
   *   - DYNAMIC MSDF: paths are emitted by the SDF worker alongside its
   *     atlas tile and committed by `buildDynamicBitmapFont` via
   *     `store.setPaths`. Available as soon as the bake completes.
   *   - STATIC MSDF (e.g. bundled Inter): the worker is never invoked, so
   *     the store starts empty for the slot. The first stroke request
   *     pokes `staticStrokePathBridge.requestPaths`, which lazy-extracts
   *     via main-thread HarfBuzz and writes back into the SAME store.
   *     On completion the bridge fires `onPathsReady` → this TextShape
   *     flips dirty → next pass finds paths in the store and paints.
   *
   * Returns null when:
   *   - the layout has no runs (empty text node),
   *   - no font store is active (test wiring missing),
   *   - the first run's font isn't registered (still loading),
   *   - the static-font extract is still in-flight (FOUT-style wait — the
   *     bridge's `onPathsReady` will trigger a retry).
   */
  private lookupGlyphPaths(layout: LayoutResult): ReadonlyMap<number, string> | null {
    if (layout.lines.length === 0) return null;
    const firstRun = layout.lines[0]!.runs[0];
    if (!firstRun) return null;
    const store = getActiveFontStore();
    if (!store) return null;
    // Map (family, weight, italic) → registered font's hash via the same
    // registry the prewarm uses for its store keys. Both sides ALWAYS
    // route through the canonical entry (no subsetTag) — strokes only
    // need the full-coverage typeface; per-codepoint subset routing is
    // a fill concern.
    const italic = firstRun.fontStyle === 'italic';
    const registered = getRegistered(firstRun.fontFamily, firstRun.fontWeight, italic);
    if (!registered) return null;
    const storeKey = {
      family: firstRun.fontFamily,
      fontHash: registered.hash,
      weight: firstRun.fontWeight,
      italic,
      axesKey: '',
    };
    const paths = store.getPaths(storeKey);

    // If the slot is filled by a STATIC MSDF binary AND we don't yet have
    // every codepoint the layout uses cached, kick off a main-thread HB
    // extract. The bridge writes into the same store on completion and
    // fires `onPathsReady`, which dirties this shape for a re-recompute.
    // For dynamic fonts the worker already populated the store, so this
    // branch is skipped (the store has paths from the bake response).
    if (isStaticMsdfFont(firstRun.fontFamily, firstRun.fontWeight, italic)) {
      const docCps = this.collectLayoutCodepoints(layout);
      const missing = paths
        ? this.codepointsNotIn(docCps, paths)
        : docCps;
      if (missing.length > 0) {
        const bridge = getStaticStrokePathBridge();
        bridge?.requestPaths(registered, missing);
      }
    }
    return paths;
  }

  /**
   * Flatten every codepoint the layout uses through the first run's font.
   *
   * v1 stroke pipeline uses the first run's font for the whole composite
   * (see `lookupGlyphPaths` comment), so we collect codepoints across ALL
   * runs regardless of their own font tuple — they'll all get strokes
   * sourced from `registered`'s glyph outlines. Matches the visible
   * behaviour the user sees today; the v2 follow-up will split per-font.
   *
   * Deduplicated via a Set — typical doc has 26 distinct lowercase chars,
   * never grows past low thousands, so the iteration is cheap.
   */
  private collectLayoutCodepoints(layout: LayoutResult): number[] {
    const set = new Set<number>();
    for (const line of layout.lines) {
      for (const run of line.runs) {
        const text = run.text;
        for (let i = 0; i < text.length; i++) {
          const cp = text.codePointAt(i);
          if (cp === undefined) continue;
          set.add(cp);
          if (cp > 0xffff) i++;
        }
      }
    }
    return [...set];
  }

  /** Codepoints in `all` that aren't keys of `paths`. */
  private codepointsNotIn(
    all: readonly number[],
    paths: ReadonlyMap<number, string>,
  ): number[] {
    const out: number[] = [];
    for (const cp of all) {
      if (!paths.has(cp)) out.push(cp);
    }
    return out;
  }

  /**
   * Flatten the layout into RunPlacements for stroke compositing.
   *
   * Each placement carries the run's pen origin: `baseX` is the leading
   * edge of the run on the inline axis (matches the fill path's
   * `runStartX`); `baseY` is the LINE BASELINE in node-local y-DOWN pixel
   * coords — HarfBuzz's path origin y=0 lands here. The negative-Y scale
   * in `buildStrokeGraphics` puts descenders BELOW this y.
   *
   * `line.baseline` semantics (verified in layout.ts:114): set to
   * `lineBlockSize * 0.8` — the baseline's offset from `line.blockStart`
   * along the block axis (i.e. y-down within the line in horizontal-tb).
   * So `baseY = lineRect.y + line.baseline` lands on the typographic
   * baseline. For non-horizontal writing modes (none currently shipped)
   * this would need to swap axes; today's only mode is horizontal-tb.
   */
  private collectStrokeRunPlacements(layout: LayoutResult): StrokeRunPlacement[] {
    if (!this.currentState) return [];
    const boxWidth = this.currentState.boxWidth;
    const out: StrokeRunPlacement[] = [];
    for (const line of layout.lines) {
      const lineRect = logicalToPhysical({
        inlineStart: lineStartX(line, boxWidth),
        blockStart: line.blockStart,
        inlineSize: line.inlineSize,
        blockSize: line.blockSize,
        writingMode: layout.writingMode,
        containerInlineSize: boxWidth,
      });
      // Same justify-slack distribution the fill path uses, so the stroke
      // glyphs land precisely under their painted fills.
      const slackPerGap =
        line.justifySlack > 0 && line.runs.length > 1
          ? line.justifySlack / (line.runs.length - 1)
          : 0;
      let runStartX = lineRect.x;
      const baseY = lineRect.y + line.baseline;
      for (let i = 0; i < line.runs.length; i++) {
        const run = line.runs[i]!;
        out.push({ run, baseX: runStartX, baseY });
        runStartX += run.inlineSize;
        if (i < line.runs.length - 1) runStartX += slackPerGap;
      }
    }
    return out;
  }

  /**
   * Font's units-per-em — drives the design-units → pixels scale in
   * `buildStrokeGraphics`.
   *
   * Per-font lookup: read from the active `SdfBitmapFontStore`, which the
   * dynamic SDF prewarm and the static stroke path bridge BOTH populate
   * via `setPaths(..., upem)` / `set(..., upem)`. Fallback to 2048 (the
   * most common modern TrueType value — Inter, Roboto, Lobster, Bebas
   * Neue all inherit 2048) when the store has no upem yet — happens
   * during the first frames after a font registers but before the bake
   * has committed metrics. Wrong scale for ~one frame in that window is
   * acceptable; the next pass picks up the real value.
   *
   * Looks up under the same store key the stroke pipeline already uses
   * (first run's font), so multi-font text nodes share the same v1
   * limitation that already exists in `lookupGlyphPaths`.
   */
  private lookupFontUpem(layout: LayoutResult): number {
    const FALLBACK_UPEM = 2048;
    if (layout.lines.length === 0) return FALLBACK_UPEM;
    const firstRun = layout.lines[0]!.runs[0];
    if (!firstRun) return FALLBACK_UPEM;
    const store = getActiveFontStore();
    if (!store) return FALLBACK_UPEM;
    const italic = firstRun.fontStyle === 'italic';
    const registered = getRegistered(firstRun.fontFamily, firstRun.fontWeight, italic);
    if (!registered) return FALLBACK_UPEM;
    return store.getUpem({
      family: firstRun.fontFamily,
      fontHash: registered.hash,
      weight: firstRun.fontWeight,
      italic,
      axesKey: '',
    }) ?? FALLBACK_UPEM;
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
 * Compute the line's canonical baseline y. Uses the first run's font as
 * the anchor — when every run on a line uses the same font (typical
 * case before cross-family fallback), the result is identical to the
 * pre-fallback behavior of "every BitmapText anchored at lineTopY".
 * Only when a line ends up with mixed fonts (fallback in play) does this
 * matter — each run's `computePerFontTopY` will then offset relative to
 * THIS shared baseline so all fonts paint to the same y.
 *
 * Falls back to `lineTopY + lineHeight * 0.8` (the layout's own baseline
 * approximation) when the first font isn't in PIXI's Cache yet. This
 * matches what the layout uses for `line.baseline` and keeps the cold-
 * start path stable.
 */
function computeLineBaselineY(
  line: { runs: readonly LayoutRun[]; blockSize: number },
  lineTopY: number,
): number {
  // Duck-typed parameter — we only need `runs[]` and `blockSize`.
  const firstRun = line.runs[0];
  if (firstRun) {
    const italic = firstRun.fontStyle === 'italic';
    const familyName = getMsdfFontFamily(firstRun.fontFamily, firstRun.fontWeight, italic);
    const font = familyName ? lookupBitmapFont(familyName) : null;
    if (font) {
      const scale = firstRun.fontSize / font.baseMeasurementFontSize;
      return lineTopY + font.baseLineOffset * scale;
    }
  }
  // Fall back to the layout's `lineBlockSize * 0.8` baseline rule.
  // Keeps cold-start sane until the BitmapFont lands in Cache.
  return lineTopY + line.blockSize * 0.8;
}

/**
 * Shift the run's `bt.y` so the BitmapFont's internal baseline lands at
 * the line's shared baseline (`lineBaselineRefY`). PixiJS will draw
 * glyphs at `bt.y + font.baseLineOffset * scale + glyph.yOffset * scale`,
 * so `bt.y = baseline - baseLineOffset * scale` guarantees the baseline
 * sits at `baseline` regardless of which font this run uses.
 *
 * Falls back to `defaultLineTopY` (the shared lineTopY value) when the
 * font hasn't landed in Cache yet — keeps the run renderable during
 * cold-start with minor visual misalignment until the bake completes.
 */
function computePerFontTopY(
  run: LayoutRun,
  fontOverride: { family: string; weight: number; italic: boolean } | null,
  lineBaselineRefY: number,
  defaultLineTopY: number,
): number {
  const family = fontOverride?.family ?? run.fontFamily;
  const weight = fontOverride?.weight ?? run.fontWeight;
  const italic = fontOverride?.italic ?? (run.fontStyle === 'italic');
  const familyName = getMsdfFontFamily(family, weight, italic);
  if (!familyName) return defaultLineTopY;
  const font = lookupBitmapFont(familyName);
  if (!font) return defaultLineTopY;
  const scale = run.fontSize / font.baseMeasurementFontSize;
  return lineBaselineRefY - font.baseLineOffset * scale;
}

/**
 * Resolve the BitmapFont registered under `${family}-${weight}-${slant}-MSDF-bitmap`
 * via PixiJS's global `Cache`. Returns null when the bake hasn't completed
 * yet (caller falls back to the lineTopY default).
 */
function lookupBitmapFont(bitmapFontFamily: string): PIXI.BitmapFont | null {
  const key = `${bitmapFontFamily}-bitmap`;
  if (!PIXI.Cache.has(key)) return null;
  return (PIXI.Cache.get(key) as PIXI.BitmapFont | undefined) ?? null;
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
