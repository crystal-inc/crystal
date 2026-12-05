/**
 * Walk EVERY frame-with-layout-grids in the scene into the WORLD-space overlay
 * bands the render-core chrome pass draws (`FlatLayoutGrid[]`).
 *
 * The reference tool renders grids on ALL frames that carry a grid, not just the
 * selected ones — so this collector is O(scene), walking `graph.getAllNodes()`
 * rather than the selection. The per-frame band GEOMETRY only runs for frames
 * that actually carry a visible grid (rare — grids are opt-in), so the walk cost
 * is a Map iteration + a component check per node. That O(scene) walk is why the
 * caller (`ChromeProducer`) CACHES this result and recomputes it only on a
 * grid-relevant `DirtyFlags` change — grids are pan- AND zoom-invariant world
 * rects, so a pure pan / zoom / non-grid edit never re-enters this function.
 *
 * The band geometry is the engine's single source of truth: `computeGridLines`
 * (also the future snap-target source) returns frame-LOCAL bands, which this
 * collector offsets by the frame's world position into world-space rects. Frame
 * ROTATION is NOT applied — bands ride the wire as axis-aligned world rects (the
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
} from '@repo/engine/layout';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import {
  getEffectiveLocalSize,
  getEffectiveWorldTransform,
} from '../../core/effectiveTransform';
import { packRgbaStraight } from '../delta/encodeSections';
import type { FlatLayoutGrid } from './encodeChrome';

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
  const out: FlatLayoutGrid[] = [];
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
      const color = packRgbaStraight(grid.color);

      if (lines.axis === 'x') {
        // Columns → vertical bands: offset on x, full frame height.
        for (const band of lines.bands) {
          out.push({
            x: world.x + band.start,
            y: world.y,
            w: band.length,
            h: frameSize.height,
            color,
          });
        }
      } else if (lines.axis === 'y') {
        // Rows → horizontal bands: offset on y, full frame width.
        for (const band of lines.bands) {
          out.push({
            x: world.x,
            y: world.y + band.start,
            w: frameSize.width,
            h: band.length,
            color,
          });
        }
      } else {
        // Grid → the cross product of the x-axis cells (`bands`) and y-axis cells
        // (`crossBands`): one rect per cell.
        const crossBands = lines.crossBands ?? [];
        for (const xBand of lines.bands) {
          for (const yBand of crossBands) {
            out.push({
              x: world.x + xBand.start,
              y: world.y + yBand.start,
              w: xBand.length,
              h: yBand.length,
              color,
            });
          }
        }
      }
    }
  }

  return sourceSummary === null
    ? out
    : {
        bands: out,
        hasGeometrySensitiveSources: sourceSummary.hasGeometrySensitiveSources,
        sourceCount,
      };
}
