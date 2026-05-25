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
import { hasMsdfFont, buildBitmapTextForRun, onMsdfRegistered } from '../msdf';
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

    // Resolve the node-level fill + stroke ONCE per pass. The first visible
    // solid fill (if any) overrides every run's mark color; the first visible
    // solid stroke (if any, with width > 0) drives the 4-direction ghost
    // outline. See resolveNodeTextPaint.ts for the v1 limitations (gradients
    // skipped, position ignored, single-fill).
    const nodePaint = resolveNodeTextPaint(this.node);
    const fillOverride =
      nodePaint.fillTint !== null
        ? { tint: nodePaint.fillTint, alpha: nodePaint.fillAlpha }
        : null;
    const strokeOverride =
      nodePaint.strokeTint !== null && nodePaint.strokeWidth > 0
        ? { tint: nodePaint.strokeTint, alpha: nodePaint.strokeAlpha }
        : null;
    const strokeWidth = nodePaint.strokeWidth;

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
      const lineTopY = lineRect.y;

      for (let runIdx = 0; runIdx < line.runs.length; runIdx++) {
        const run = line.runs[runIdx]!;
        const italic = run.fontStyle === 'italic';
        const currentAbsRunIdx = absoluteRunIdx++;

        // Per-run MSDF dispatch with FOUT-mitigation fallback.
        //
        // The dispatch decides which (family, weight, italic) tuple to
        // actually render with. Three cases:
        //   1. Run's target font IS baked → render with it (preferred).
        //   2. Target NOT baked but a `lastGoodFonts[i]` from a prior pass IS
        //      baked → render with the previous tuple as a temporary
        //      stand-in. User keeps seeing readable text during the SDF
        //      worker's ~100-500 ms bake window. The flicker on swap-in is
        //      the same as Figma's font-load behavior.
        //   3. Neither available → skip-render this run. Cold-start only:
        //      first paint after node creation defaults to Inter, which is
        //      ALWAYS loaded as static MSDF, so case 3 essentially never
        //      fires in practice. If it does (e.g. registry cleared mid-
        //      session), the run is invisible until SDF lands.
        //
        // `missingFontInThisPass` is set in cases 2 AND 3 so the next
        // `onUpdate` (fired by `onMsdfRegistered` → markDirty when the real
        // font registers) repaints, promoting the fallback to the real font.
        const realFontLoaded = hasMsdfFont(run.fontFamily, run.fontWeight, italic);
        let fontOverride: { family: string; weight: number; italic: boolean } | null = null;
        if (!realFontLoaded) {
          const prev = this.lastGoodFonts[currentAbsRunIdx];
          if (prev && hasMsdfFont(prev.family, prev.weight, prev.italic)) {
            fontOverride = prev;
          }
          missingFontInThisPass = true;
        }

        if (realFontLoaded || fontOverride !== null) {
          // Ghost outline (v1): when a node has a visible solid stroke, paint
          // 4 cardinal-offset copies BEFORE the main glyph so they render
          // behind it (PixiJS array order = z-order). This is a cheap "good
          // enough" outline; a proper SDF-shader outline would extend the
          // smoothstep in PixiJS's SdfShader against the `uDistance` uniform
          // — see TODO at end of file.
          if (strokeOverride && strokeWidth > 0) {
            const dirs: ReadonlyArray<[number, number]> = [
              [strokeWidth, 0],
              [-strokeWidth, 0],
              [0, strokeWidth],
              [0, -strokeWidth],
            ];
            for (const [dx, dy] of dirs) {
              const ghost = buildBitmapTextForRun(
                run,
                { x: runStartX + dx, y: lineTopY + dy },
                { tintOverride: strokeOverride, fontOverride },
              );
              if (ghost) sprites.push(ghost);
            }
          }
          const bt = buildBitmapTextForRun(
            run,
            { x: runStartX, y: lineTopY },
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
 * TODO(text-stroke): the 4-direction ghost-outline above is a v1 approximation
 * — fast and correct for typical stroke widths but it can't honor
 * `stroke.position` (inside/center/outside) or non-solid paints, and the corners
 * are square (no miter / round join). Proper text stroking belongs in the SDF
 * shader: extend `SdfShader`'s smoothstep against the `uDistance` uniform so
 * pixels in `[-strokeWidth/2, +strokeWidth/2]` around the distance-field 0.5
 * isoline render the stroke color and pixels strictly inside render the fill
 * color. That gives true outside/center/inside positioning with arbitrary
 * stroke widths at sub-pixel cost and zero ghost-copy overhead.
 */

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
