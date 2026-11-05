import {
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/geometry-projection';
import { createTextLayoutMetricsRequest } from '@repo/renderer/text-metrics';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { CrystalLocalBox, CrystalTextExtent } from './types';

export interface MeasureSceneGeometryInput {
  /** The materialized scene. Only read: the projection's patches are returned, never written. */
  readonly graph: SceneGraphLike;
  /** Nodes to project and measure; every one must be present in `graph`. */
  readonly nodeIds: readonly string[];
  readonly environment: GeometryProjectionEnvironment;
  readonly textLayoutMetrics: TextLayoutMetricsProvider;
  /** Fixpoint passes of the projection. */
  readonly maxPasses: number;
  /** Encoded text one projection pass may measure. */
  readonly maxTextBytesPerPass: number;
}

export interface MeasuredSceneGeometry {
  /** Resolved local box of every node in `nodeIds`: the projected one, else the stored one. */
  readonly boxes: Map<string, CrystalLocalBox>;
  /** Measured content extent of each text node in `nodeIds`, at its resolved box. */
  readonly textExtents: Map<string, CrystalTextExtent>;
  /** The boxes the projection moved, keyed by node id — what a caller would commit. */
  readonly patches: ReadonlyMap<string, CrystalLocalBox>;
  /** Stable codes for what stopped the projection or a measurement short, unsorted. */
  readonly diagnostics: readonly string[];
}

/**
 * Geometry as the editor would show it, over a scene that already exists: the renderer's
 * scene-geometry projection (text intrinsic sizing, auto-layout, group resize, constraints,
 * auto-fit) runs over `graph`, and every text node's content is then measured at its resolved box.
 *
 * Nothing is committed: the projected boxes are returned as `patches` (and folded into `boxes`).
 * A projection that throws is reported as `projection-failed:<name>` with the stored boxes kept; a
 * text node whose measurement throws is reported as `text-measurement-failed` and has no extent.
 */
export function measureSceneGeometry(input: MeasureSceneGeometryInput): MeasuredSceneGeometry {
  const { graph, nodeIds, textLayoutMetrics: metrics } = input;
  const diagnostics = new Set<string>();
  const patched = new Map<string, CrystalLocalBox>();
  try {
    const result = projectSceneGeometry(graph, {
      environment: input.environment,
      textLayoutMetrics: metrics,
      allowedNodeIds: nodeIds,
      maxPasses: input.maxPasses,
      maxTextMeasurementBytesPerPass: input.maxTextBytesPerPass,
    });
    for (const patch of result.patches) patched.set(patch.nodeId, patch.transform);
    for (const entry of result.diagnostics) diagnostics.add(`projection:${entry.kind}`);
  } catch (cause) {
    diagnostics.add(`projection-failed:${cause instanceof Error ? cause.name : 'unknown'}`);
  }

  const boxes = new Map<string, CrystalLocalBox>();
  const textExtents = new Map<string, CrystalTextExtent>();
  for (const id of nodeIds) {
    const node = graph.getNode(id)!;
    const box = patched.get(id) ?? node.components.transform;
    boxes.set(id, box);
    const text = node.components.text;
    if (!text) continue;
    try {
      const measured = metrics.measureText(
        createTextLayoutMetricsRequest({
          nodeId: id,
          revision: 1,
          text,
          boxWidth: box.width,
          boxHeight: box.height,
          internFont: (family, weight, italic) => metrics.internFont(family, weight, italic),
        }),
      );
      // A wrapping mode reports its paragraph's single-line (intrinsic) width; the lines it lays
      // out never run past the box they wrap in, so that is what the text occupies.
      const wraps = text.autoResize === 'fixed' || text.autoResize === 'auto-height';
      textExtents.set(id, {
        width: wraps ? Math.min(measured.logicalSize.width, box.width) : measured.logicalSize.width,
        height: measured.logicalSize.height,
      });
    } catch {
      diagnostics.add('text-measurement-failed');
    }
  }
  return { boxes, textExtents, patches: patched, diagnostics: [...diagnostics] };
}
