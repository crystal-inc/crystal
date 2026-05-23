/**
 * TextShape — CanvasKit + atlas + custom-shader-mesh pipeline.
 *
 * Layout pipeline (engine-side, unchanged): `layoutTextDoc(fragment, options)`
 * produces a `LayoutResult` with lines/runs and pm-coordinates. This is the
 * authority for wrap, alignment, truncation, list prefixes, paragraph attrs.
 *
 * Rasterization pipeline (new): for each `LayoutRun`, we re-shape its text
 * through CanvasKit to get glyph IDs + per-glyph advances. Each glyph is
 * rasterized into a shared atlas via `TextAtlasService`; the atlas tile's
 * UV coords feed a Mesh that paints all the glyphs with one draw call.
 *
 * `getLayoutSnapshot()` exposes the raw `LayoutResult` for editor overlays —
 * same shape the engine-side helpers (`mapPMPosToLayout`, `screenPosToPMPos`)
 * expect. Snapshot byte-equivalence is preserved automatically: we keep
 * delegating to `layoutTextDoc`.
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
import { getFontHash, getRegistered, getAllRegistered } from '../canvaskit/fontRegistry';
import { shapeRunWithSkia } from './skiaRunShape';
import { buildTextMesh, type GlyphPlacement } from './mesh';
import type { TextAtlasService } from './TextAtlasService';
import type { SkiaGlyphRun, SkiaLine, SkiaParagraph } from '../canvaskit/skiaParagraph';

interface TextState {
  doc: Y.XmlFragment;
  autoResize: AutoResizeMode;
  verticalAlign: VerticalAlign;
  textTruncation: TextTruncation;
  boxWidth: number;
  boxHeight: number;
  maxLines: number | null;
}

/**
 * Round a font size to a power-of-2 atlas bucket so neighboring sizes share
 * tiles. `16` and `16.5` both round to `16` and key the same atlas entry.
 * Step is 1px — sufficient at typical UI sizes; revisit if very small / very
 * large headings stress the cache.
 */
function sizeBucketFor(fontSizePx: number): number {
  return Math.max(1, Math.round(fontSizePx));
}

export class TextShape extends BaseShape {
  private textContainer: PIXI.Container;
  private currentDoc: Y.XmlFragment | null = null;
  private observer = (): void => this.markDirty();
  private dirty = true;
  private currentState: TextState | null = null;
  private layoutCache: LayoutResult | null = null;
  private currentMesh: PIXI.Mesh<PIXI.Geometry, PIXI.Shader> | null = null;
  private recomputeToken = 0;
  private destroyed = false;

  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
    this.textContainer = new PIXI.Container();
    this.container.addChild(this.textContainer);
  }

  protected drawShape(_g: PIXI.Graphics): void {
    // Text has no vector geometry — rendering happens via the atlas mesh.
  }

  protected onCreate(): void {
    this.syncText();
  }

  protected onUpdate(): void {
    this.syncText();
    if (this.dirty) {
      void this.recompute();
    }
  }

  protected onDestroy(): void {
    this.destroyed = true;
    if (this.currentDoc) {
      this.currentDoc.unobserveDeep(this.observer);
      this.currentDoc = null;
    }
    if (this.currentMesh) {
      try {
        this.currentMesh.destroy();
      } catch {
        // Already destroyed by container teardown.
      }
      this.currentMesh = null;
    }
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

    this.currentState = newState;
  }

  /**
   * Recompute layout + mesh. Async so we can await CanvasKit + atlas allocs.
   *
   * Concurrency: `recomputeToken` increments on every entry. If a newer call
   * begins before this one finishes, the in-flight one's results are dropped
   * (we'd otherwise overwrite fresher state with stale mesh data). The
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

    // Step 1 — layout (sync, the snapshot's source of truth).
    const layout = layoutTextDoc(this.currentDoc, options);
    this.layoutCache = layout;
    this.dirty = false;

    // Step 2 — look up the atlas service. Without it (engine not yet wired)
    // we paint no glyphs this frame, but decorations + list prefixes still
    // render (they don't depend on the atlas). The snapshot is also still
    // available for the editor overlay and TextAutoResizeSystem.
    const atlas = this.context.getPlugin<TextAtlasService>('text-atlas');
    if (!atlas) {
      this.clearMesh();
      this.textContainer.addChild(this.buildOverlay(layout, this.currentState.boxWidth));
      return;
    }

    // Step 3 — shape + rasterize each run; build the placements + a
    // SkiaParagraph-shaped wrapper that buildTextMesh consumes. Positions
    // come from `layout` (not Skia) so the snapshot stays the source of
    // truth for line/run geometry.
    const skiaLines: SkiaLine[] = [];
    const placements: GlyphPlacement[] = [];
    const boxWidth = this.currentState.boxWidth;

    for (let lineIdx = 0; lineIdx < layout.lines.length; lineIdx++) {
      if (myToken !== this.recomputeToken || this.destroyed) return;

      const line = layout.lines[lineIdx]!;
      const lineRect = logicalToPhysical({
        inlineStart: lineStartX(line, boxWidth),
        blockStart: line.blockStart,
        inlineSize: line.inlineSize,
        blockSize: line.blockSize,
        writingMode: layout.writingMode,
        containerInlineSize: boxWidth,
      });

      // Justify-slack distribution mirrors the legacy emit logic — split
      // evenly between (runs.length - 1) gaps.
      const slackPerGap =
        line.justifySlack > 0 && line.runs.length > 1
          ? line.justifySlack / (line.runs.length - 1)
          : 0;

      const skRuns: SkiaGlyphRun[] = [];
      // mesh.ts computes per-glyph baselineY = line.blockStart + line.baseline.
      // We want glyphs to paint as if their tile-top sat at `lineRect.y +
      // (line.baseline - tileOriginY)`, mirroring the legacy code where
      // PIXI.Text placed each glyph with its baseline at lineY +
      // ascent_above_baseline. To get there, we set the synthetic
      // SkiaLine's blockStart = lineRect.y and baseline = line.baseline
      // (the original ascent-above-line-top from LayoutLine).

      for (let runIdx = 0; runIdx < line.runs.length; runIdx++) {
        const run = line.runs[runIdx]!;
        const shape = await shapeRunWithSkia(run);
        if (myToken !== this.recomputeToken || this.destroyed) return;

        const fontHash = getFontHash(run.fontFamily);
        // If the font isn't registered yet, skip rasterization for this run
        // — the next dirty pass will retry. Skia's ParagraphBuilder is the
        // canonical font-registration check; if `getAllRegistered()` is
        // empty the shape will use Skia's fallback typeface and the atlas
        // key uses a placeholder hash, which is fine (the renderer just
        // paints whatever Skia drew, faithful to the laid-out geometry).
        const atlasFontHash = fontHash ?? `unregistered:${run.fontFamily}`;
        const sizeBucket = sizeBucketFor(run.fontSize);

        const skRunPlacements: { placement: GlyphPlacement; advanceX: number; advanceY: number }[] =
          [];
        for (let g = 0; g < shape.glyphIds.length; g++) {
          if (myToken !== this.recomputeToken || this.destroyed) return;
          const glyphId = shape.glyphIds[g]!;
          const alloc = await atlas.getOrAllocGlyph({
            fontHash: atlasFontHash,
            sizeBucket,
            weight: run.fontWeight,
            glyphId,
            axes: '',
            subpixelBin: 0,
            rasterize: {
              // No `typeface` here — we look up via family in the
              // rasterizer. Since the rasterizer requires one, find it via
              // the font registry.
              typeface: getTypefaceForFamily(run.fontFamily),
              sizePx: run.fontSize,
              italic: run.fontStyle === 'italic',
              weight: run.fontWeight,
              axes: {},
              color: run.color,
              isColorGlyph: false,
            },
          });
          if (myToken !== this.recomputeToken || this.destroyed) return;
          if (!alloc) {
            // Atlas full or glyph too large — skip this glyph. The mesh
            // builder's placement map naturally renders nothing for
            // unmatched indices.
            continue;
          }
          skRunPlacements.push({
            placement: {
              lineIndex: lineIdx,
              runIndex: runIdx,
              glyphIndex: g,
              location: alloc.location,
              tileOriginX: alloc.tileOriginX,
              tileOriginY: alloc.tileOriginY,
            },
            advanceX: shape.advancesX[g] ?? 0,
            advanceY: shape.advancesY[g] ?? 0,
          });
        }

        for (const p of skRunPlacements) placements.push(p.placement);

        const sumAdvanceX = skRunPlacements.reduce((s, p) => s + p.advanceX, 0);
        skRuns.push({
          text: run.text,
          glyphIds: shape.glyphIds,
          advancesX: shape.advancesX,
          advancesY: shape.advancesY,
          clusters: [],
          fontFamily: run.fontFamily,
          fontSize: run.fontSize,
          fontWeight: run.fontWeight,
          italic: run.fontStyle === 'italic',
          color: run.color,
          pmStart: run.pmStart,
          pmEnd: run.pmEnd,
          // Use the cumulative shaped-advance for the layout-cursor in
          // mesh.ts. `runStartInline` is then bumped by this amount before
          // the next run starts.
          inlineSize: sumAdvanceX,
        });

        if (runIdx < line.runs.length - 1) {
          // mesh.ts re-derives runStartInline as cumulative run inlineSize
          // — we encode the justify slack by widening the run's effective
          // inlineSize by `slackPerGap`. Since per-glyph positions inside
          // the run are driven by `advancesX` not `inlineSize`, the slack
          // appears as a gap AFTER the last glyph of the run.
          const lastRunIdx = skRuns.length - 1;
          if (lastRunIdx >= 0 && slackPerGap > 0) {
            const last = skRuns[lastRunIdx]!;
            skRuns[lastRunIdx] = { ...last, inlineSize: last.inlineSize + slackPerGap };
          }
        }
      }

      // Wrap the run list as a single "line" the mesh builder consumes.
      // blockStart = lineRect.y + line.baseline puts the per-glyph pen y
      // at the line baseline; the mesh builder's tileY = pen - tileOriginY
      // then matches what PIXI.Text would have rendered.
      skiaLines.push({
        runs: skRuns,
        baseline: 0,
        blockSize: lineRect.height,
        inlineSize: skRuns.reduce((s, r) => s + r.inlineSize, 0),
        blockStart: lineRect.y + line.baseline,
        isFirstLineOfParagraph: line.isFirstLineOfParagraph,
        isLastLineOfParagraph: line.isLastLineOfParagraph,
        pmStart: line.pmStart,
        pmEnd: line.pmEnd,
      });
    }

    // We deliberately bypass `runStartInline=0` at run start in mesh.ts. The
    // mesh builder accumulates `runStartInline += run.inlineSize` per run
    // starting from 0, so first-run glyphs land at x=0..inlineSize. We need
    // them to land at `lineRect.x..lineRect.x+inlineSize`. To shift the
    // whole mesh per-line by `lineRect.x`, we OFFSET each placement's
    // `tileOriginX` by `lineRect.x` so the tile draws at the right inline
    // offset. We computed `lineRect.x` per line — re-apply now.
    const offsetByLine = new Map<number, number>();
    for (let lineIdx = 0; lineIdx < layout.lines.length; lineIdx++) {
      const line = layout.lines[lineIdx]!;
      const lineRect = logicalToPhysical({
        inlineStart: lineStartX(line, boxWidth),
        blockStart: line.blockStart,
        inlineSize: line.inlineSize,
        blockSize: line.blockSize,
        writingMode: layout.writingMode,
        containerInlineSize: boxWidth,
      });
      offsetByLine.set(lineIdx, lineRect.x);
    }
    for (const p of placements) {
      const lineX = offsetByLine.get(p.lineIndex) ?? 0;
      // mesh.ts computes `tileX = penX - tileOriginX`; subtracting the line
      // offset from tileOriginX shifts the tile right by `lineX`, parking
      // the run at the post-alignment column.
      p.tileOriginX = p.tileOriginX - lineX;
    }

    // Step 4 — build the SkiaParagraph wrapper. The mesh builder only reads
    // `lines[].runs[].glyphIds + advancesX + advancesY + inlineSize + color`
    // and `lines[].baseline + blockStart`. Empty fields are filler.
    const skiaParagraph: SkiaParagraph = {
      lines: skiaLines,
      inlineSize: layout.inlineSize,
      blockSize: layout.blockSize,
      truncated: layout.truncated,
      // The mesh builder never touches this — we satisfy the type with a
      // stub. Real Skia paragraph lifetimes are owned by `paragraphBuilder`
      // callers (currently nobody on the production path).
      paragraph: {} as SkiaParagraph['paragraph'],
    };

    // Bail if a newer recompute superseded us between the last await and now.
    if (myToken !== this.recomputeToken || this.destroyed) return;

    // Find the GPU texture source for the first R8 atlas page. v1: we
    // assume single-page R8 — color glyph (RGBA8) support is a future
    // task. Multi-page R8 also lands later (separate mesh per page).
    const textureSource = atlas.getTextureSource('R8', 0);
    if (!textureSource) {
      // Nothing was uploaded yet — no glyphs landed in the atlas. Clear
      // any stale mesh and bail. Decorations + list prefixes still paint.
      this.clearMesh();
      this.textContainer.addChild(this.buildOverlay(layout, this.currentState.boxWidth));
      return;
    }

    const built = buildTextMesh({
      paragraph: skiaParagraph,
      placements,
      atlasTextureSource: textureSource,
      atlasPageWidth: atlas.pageWidth,
      atlasPageHeight: atlas.pageHeight,
    });

    if (myToken !== this.recomputeToken || this.destroyed) {
      // We were preempted while building. Tear the (orphan) mesh down so it
      // doesn't leak its buffers, then return.
      try {
        built.mesh.destroy();
      } catch {
        // Already destroyed — non-fatal.
      }
      return;
    }

    this.clearMesh();
    this.textContainer.addChild(built.mesh);
    this.currentMesh = built.mesh;
    // Decorations + list prefixes draw on TOP of glyphs in the same container.
    this.textContainer.addChild(this.buildOverlay(layout, this.currentState.boxWidth));
  }

  /**
   * Build a container with non-glyph overlays — text decorations (underline,
   * strike, underline-strike) and list-prefix glyphs (bullets, numbers).
   * These render via legacy PIXI primitives (Graphics + Text) because they're
   * fixed glyph counts per line and don't justify Skia/atlas/mesh complexity.
   *
   * Math mirrors the main mesh pipeline exactly: same `logicalToPhysical`
   * line rect, same justify-slack distribution between runs. The original
   * implementation lived in TextShape.emitRun + TextShape.drawDecoration
   * (pre-cutover); we preserve its semantics one-for-one.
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

  private clearMesh(): void {
    if (this.currentMesh) {
      try {
        this.textContainer.removeChild(this.currentMesh);
      } catch {
        // Already detached.
      }
      try {
        this.currentMesh.destroy();
      } catch {
        // Already destroyed.
      }
      this.currentMesh = null;
    }
    // Defensive: also remove any other children that may have accumulated
    // (mostly relevant after a destroy/recreate cycle).
    const remaining = this.textContainer.removeChildren();
    for (const child of remaining) {
      try {
        child.destroy();
      } catch {
        // Already destroyed.
      }
    }
  }
}

/**
 * Render a single decoration line (underline or strike-through). Sub-marks
 * (offset/thickness/color/style) fall back to sensible defaults when null —
 * v1 doesn't implement dashed / wavy / dotted patterns, just solid lines.
 * Math copied verbatim from the pre-cutover TextShape.drawDecoration.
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

/**
 * Look up a registered `Typeface` for the given family. The SkiaRasterizer
 * requires one; when nothing is registered yet, we throw — the caller is
 * expected to register fonts before painting text.
 */
function getTypefaceForFamily(
  family: string,
): import('canvaskit-wasm').Typeface {
  const entry = getRegistered(family);
  if (entry) return entry.typeface;
  const all = getAllRegistered();
  if (all.length > 0) return all[0]!.typeface;
  throw new Error(`TextShape: no Skia Typeface registered for family "${family}"`);
}
