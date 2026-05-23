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
import { getNearestRegistered } from '../canvaskit/fontRegistry';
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

/**
 * Serialize a variable-font axes map into a deterministic atlas-key fragment.
 * Entries are sorted by axis name so `{ wght: 700, slnt: -10 }` and
 * `{ slnt: -10, wght: 700 }` produce the same key, and the result joins to a
 * compact `axis=value|axis=value` string — short enough to keep atlas keys
 * cheap, deterministic enough to use as a cache key alongside `glyphId` and
 * `fontHash`.
 */
function encodeAxes(axes: Record<string, number>): string {
  const entries = Object.entries(axes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.map(([k, v]) => `${k}=${v}`).join('|');
}

export class TextShape extends BaseShape {
  private textContainer: PIXI.Container;
  private currentDoc: Y.XmlFragment | null = null;
  private observer = (): void => this.markDirty();
  private dirty = true;
  private currentState: TextState | null = null;
  private layoutCache: LayoutResult | null = null;
  // One mesh per (format, pageIndex). The atlas can spill onto multiple
  // pages for R8 (single-page hits the 2048×2048 cap, paragraphs with many
  // distinct sizes/glyphs spill) and a second format for COLRv1 emoji
  // (RGBA8). Each mesh binds the matching `TextureSource`, so partitioning
  // is the only correct path until PixiJS v8 grows texture-array bindings.
  private currentMeshes: PIXI.Mesh<PIXI.Geometry, PIXI.Shader>[] = [];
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
    this.destroyAllMeshes();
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

    // Step 1 — layout (sync, the snapshot's source of truth). Wrapped in
    // try/catch because the layout snapshot powers caret/selection/auto-
    // resize systems — even if mesh building blows up downstream, those
    // consumers still need an up-to-date snapshot. We commit `layoutCache`
    // immediately and clear `dirty` so the next observer tick doesn't
    // retry the same broken pass on every frame; the mesh-side error is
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
      await this.buildMeshes(layout, myToken);
    } catch (err) {
      console.error(
        `[TextShape] mesh build failed for node ${this.node.id}:`,
        err,
      );
      // Snapshot is still valid (overlay consumers work). Leave mesh state
      // as it was — we don't want to clobber a previously-good mesh with
      // partial output from a failed pass.
    }
  }

  /**
   * Build + commit GPU meshes for the laid-out paragraph.
   *
   * Partitioned by (atlas format, atlas page index): a paragraph can spill
   * onto multiple R8 pages once a single 2048×2048 page is full, or mix R8
   * with RGBA8 once COLRv1 emoji lands. Each (format, page) pair gets its
   * own mesh because PixiJS v8 Mesh bindings are single-texture — splitting
   * is the only correct route until texture arrays are wired up.
   */
  private async buildMeshes(layout: LayoutResult, myToken: number): Promise<void> {
    if (!this.currentState) return;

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

        const italic = run.fontStyle === 'italic';
        // Look up the nearest registered face for this run's (family, weight,
        // italic) triple. Same entry powers both the atlas-key fontHash and
        // the Skia Typeface passed to the rasterizer — keeping them in
        // lockstep avoids a class of bug where the hash and outlines
        // disagree (atlas cache hit, wrong glyphs drawn).
        const entry = getNearestRegistered(run.fontFamily, run.fontWeight, italic);
        if (!entry) {
          // Family not registered yet. Skip this run's glyphs — the next
          // dirty pass will retry once bootstrap completes. We deliberately
          // do NOT fall back to the first registered family (the old
          // behaviour) because that paints "Helvetica" content with Inter
          // outlines, and the atlas would cache the wrong key.
          continue;
        }
        const atlasFontHash = entry.hash;
        const sizeBucket = sizeBucketFor(run.fontSize);
        // Variable-font wght axis. The bundled Inter binaries expose a `wght`
        // axis so a single TTF covers every numeric weight — the rasterizer
        // applies `Font.setVariations({ wght })` to instance the requested
        // weight at glyph rasterization time. We thread the same value into
        // BOTH the atlas key (via `encodeAxes`) and `rasterize.axes` so the
        // cache key and the rasterized outlines stay in lockstep — different
        // weights land in distinct atlas tiles, identical weights share one.
        const axes: Record<string, number> = { wght: run.fontWeight };
        const axesKey = encodeAxes(axes);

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
            axes: axesKey,
            subpixelBin: 0,
            rasterize: {
              // Same `entry` powers both the atlas hash and the rasterizer
              // typeface — guarantees the outlines on disk match the hash
              // keying this atlas entry.
              typeface: entry.typeface,
              sizePx: run.fontSize,
              italic,
              weight: run.fontWeight,
              axes,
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

    // Step 5 — partition placements by (format, pageIndex). The mesh builder
    // is single-texture-per-mesh; mixing pages would bind the wrong atlas
    // page for glyphs that landed elsewhere (silent corruption — glyphs draw
    // at the right rect with garbage UV-sampling from the wrong page).
    type PartitionKey = `${'R8' | 'RGBA8'}:${number}`;
    const placementsByPage = new Map<PartitionKey, GlyphPlacement[]>();
    for (const p of placements) {
      const key: PartitionKey = `${p.location.format}:${p.location.pageIndex}`;
      let arr = placementsByPage.get(key);
      if (!arr) {
        arr = [];
        placementsByPage.set(key, arr);
      }
      arr.push(p);
    }

    // If no glyphs were placed (atlas empty / all out-of-bounds / font not
    // registered), we still want to clear stale meshes + paint the overlay.
    if (placementsByPage.size === 0) {
      this.clearMesh();
      this.textContainer.addChild(this.buildOverlay(layout, this.currentState.boxWidth));
      return;
    }

    // Build one mesh per (format, page) partition. Each binds the matching
    // GPU TextureSource so UV sampling reads from the page that actually
    // holds the glyph's pixels.
    const builtMeshes: PIXI.Mesh<PIXI.Geometry, PIXI.Shader>[] = [];
    for (const [partitionKey, pagePlacements] of placementsByPage) {
      const [format, pageIndexStr] = partitionKey.split(':') as ['R8' | 'RGBA8', string];
      const pageIndex = Number(pageIndexStr);
      const textureSource = atlas.getTextureSource(format, pageIndex);
      if (!textureSource) {
        // GPU page wasn't allocated yet — skip; the next dirty frame will
        // retry once `getOrAllocGlyph` has populated it. This shouldn't
        // normally happen (we just allocated above) but guards against
        // race with another node sweeping the page mid-build.
        continue;
      }
      const built = buildTextMesh({
        paragraph: skiaParagraph,
        placements: pagePlacements,
        atlasTextureSource: textureSource,
        atlasPageWidth: atlas.pageWidth,
        atlasPageHeight: atlas.pageHeight,
      });
      builtMeshes.push(built.mesh);
    }

    if (myToken !== this.recomputeToken || this.destroyed) {
      // We were preempted while building. Tear orphan meshes down so they
      // don't leak GPU buffers.
      for (const mesh of builtMeshes) {
        try {
          mesh.destroy();
        } catch {
          // Already destroyed — non-fatal.
        }
      }
      return;
    }

    this.clearMesh();
    for (const mesh of builtMeshes) {
      this.textContainer.addChild(mesh);
      this.currentMeshes.push(mesh);
    }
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
    this.destroyAllMeshes();
    // Defensive: also remove any other children that may have accumulated
    // (mostly relevant after a destroy/recreate cycle — e.g. the overlay
    // Container from a previous pass).
    const remaining = this.textContainer.removeChildren();
    for (const child of remaining) {
      try {
        child.destroy();
      } catch {
        // Already destroyed.
      }
    }
  }

  /** Detach + destroy every mesh in `currentMeshes`, then empty the array. */
  private destroyAllMeshes(): void {
    for (const mesh of this.currentMeshes) {
      try {
        this.textContainer.removeChild(mesh);
      } catch {
        // Already detached.
      }
      try {
        mesh.destroy();
      } catch {
        // Already destroyed.
      }
    }
    this.currentMeshes = [];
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

