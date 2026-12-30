/**
 * Walk EVERY frame-with-layout-grids in the scene into the WORLD-space overlay
 * bands the render-core chrome pass draws (`FlatLayoutGrid[]`).
 *
 * The reference tool renders grids on ALL frames that carry a grid, not just the
 * selected ones, so this collector is O(scene), walking `graph.getAllNodes()`
 * rather than the selection. The per-frame band GEOMETRY only runs for frames
 * that actually carry a visible grid (rare: grids are opt-in), so the walk cost
 * is a Map iteration + a component check per node. That O(scene) walk is why the
 * caller (`ChromeProducer`) CACHES this result and recomputes it only on a
 * grid-relevant `DirtyFlags` change: grids are pan- AND zoom-invariant world
 * rects, so a pure pan / zoom / non-grid edit never re-enters this function.
 *
 * A uniform grid is a rect a cell while a chrome buffer carries the whole page's
 * rects. Past that each one is a single rect over its frame.
 *
 * The band geometry is the engine's single source of truth: `computeGridLines`
 * (also the future snap-target source) returns frame-LOCAL bands, which this
 * collector offsets by the frame's world position into world-space rects. Frame
 * ROTATION is NOT applied: bands ride the wire as axis-aligned world rects (the
 * documented v1 limitation; a rotated frame's grid does not rotate with it). The
 * grid's own `color` (RGBA, usually low-alpha) is packed straight (`0xRRGGBBAA`);
 * its own alpha carries the translucent overlay, no extra alpha applied.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  computeGridLines,
  computeGridLinesWithSourceSummary,
  type GridLines,
} from '@repo/engine/layout';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import {
  getEffectiveLocalSize,
  getEffectiveWorldTransform,
} from '../../core/effectiveTransform';
import { packRgbaStraight } from '../delta/encodeSections';
import { MAX_CHROME_RECORDS, type FlatLayoutGrid } from './encodeChrome';

export interface CollectLayoutGridsChromeInputs {
  graph: SceneGraphLike;
  presence: LocalPresenceReader;
  worldTransformCache: WorldTransformCache;
}

/** One collection result; source presence is independent of emitted geometry. */
export interface LayoutGridsChromeCollection {
  readonly bands: readonly FlatLayoutGrid[];
  readonly hasGeometrySensitiveSources: boolean;
  /** Nodes carrying at least one layout grid, visible or not. */
  readonly sourceCount: number;
}

/** One visible grid at its frame's place in the world. */
interface PlacedGrid {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly lines: GridLines;
  readonly color: number;
}

/** Append a grid's rects; `whole` gives the cells of a uniform one as the frame they fill. */
function appendGrid(
  out: FlatLayoutGrid[],
  { x, y, width, height, lines, color }: PlacedGrid,
  whole: boolean,
): void {
  const { axis, bands, crossBands = [] } = lines;
  if (axis === 'x') {
    // Columns → vertical bands: offset on x, full frame height.
    for (const band of bands)
      out.push({ x: x + band.start, y, w: band.length, h: height, color });
  } else if (axis === 'y') {
    // Rows → horizontal bands: offset on y, full frame width.
    for (const band of bands)
      out.push({ x, y: y + band.start, w: width, h: band.length, color });
  } else if (whole) {
    if (bands.length > 0 && crossBands.length > 0)
      out.push({ x, y, w: width, h: height, color });
  } else {
    // Grid → the cross product of the x-axis cells (`bands`) and y-axis cells
    // (`crossBands`): one rect per cell.
    for (const xBand of bands)
      for (const yBand of crossBands)
        out.push({
          x: x + xBand.start,
          y: y + yBand.start,
          w: xBand.length,
          h: yBand.length,
          color,
        });
  }
}

/**
 * Build the world-space overlay bands for every frame carrying a visible layout
 * grid. Empty array when no frame has a grid (the common case). Each grid's bands
 * are appended in scene order; the render-core pass fills them at `world_to_device`.
 */
export function collectLayoutGridsChrome(
  inputs: CollectLayoutGridsChromeInputs,
): FlatLayoutGrid[];
export function collectLayoutGridsChrome(
  inputs: CollectLayoutGridsChromeInputs,
  options: { includeSourceSummary: true },
): LayoutGridsChromeCollection;
export function collectLayoutGridsChrome(
  inputs: CollectLayoutGridsChromeInputs,
  options?: { includeSourceSummary: true },
): FlatLayoutGrid[] | LayoutGridsChromeCollection {
  const { graph, presence, worldTransformCache } = inputs;
  const placed: PlacedGrid[] = [];
  let records = 0;
  let sourceCount = 0;
  const sourceSummary = options?.includeSourceSummary
    ? { hasGeometrySensitiveSources: false }
    : null;

  for (const [id, node] of graph.getAllNodes()) {
    if (!hasComponent(node, 'layoutGrids')) continue;
    const grids = node.components.layoutGrids.grids;
    if (grids.length === 0) continue;
    sourceCount += 1;

    const world = getEffectiveWorldTransform(
      graph,
      worldTransformCache,
      presence,
      id,
    );
    const size =
      getEffectiveLocalSize(graph, presence, id) ?? node.components.transform;
    const frameSize = { width: size.width, height: size.height };

    for (const grid of grids) {
      if (!grid.visible) continue;
      // Reuse the existing visibility read. Source capability is accumulated
      // within geometry's existing metadata reads, not inferred from output.
      const lines =
        sourceSummary === null
          ? computeGridLines(grid, frameSize)
          : computeGridLinesWithSourceSummary(grid, frameSize, sourceSummary);
      placed.push({
        x: world.x,
        y: world.y,
        ...frameSize,
        lines,
        color: packRgbaStraight(grid.color),
      });
      records += lines.bands.length * (lines.crossBands?.length ?? 1);
    }
  }

  // Cells lie edge to edge, so the frame filled at once has their tint. It lacks
  // only the pattern of their antialiased edges at uneven zooms, which is why a page
  // keeps its cells while a chrome buffer carries them all.
  const whole = records > MAX_CHROME_RECORDS;
  const out: FlatLayoutGrid[] = [];
  for (const grid of placed) appendGrid(out, grid, whole);

  return sourceSummary === null
    ? out
    : {
        bands: out,
        hasGeometrySensitiveSources: sourceSummary.hasGeometrySensitiveSources,
        sourceCount,
      };
}
