/**
 * The product implementation of the engine SVG serializer's `TextGeometryProvider`.
 * Text is laid out only by render-core, which answers every mark of the exact
 * node or occurrence being exported (its own text and box) as outlines; each
 * outline is filled with the paint of the span it belongs to, from the same
 * flattened document render-core laid out. When render-core cannot lay the
 * text out, the provider answers `null` and the SVG reports the node rather
 * than fabricating geometry.
 */
import type { SceneGraphLike } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import type {
  TextGeometryProvider,
  TextGeometryOccurrence,
  TextOutlineRun,
} from '@repo/engine/svg-export';
import { solidFill } from '@repo/paint';
import { flattenTextNode } from '@repo/renderer/render-core/readback/flattenTextDoc';
import {
  type TextLayoutSource,
  resolveOccurrenceTextOutlinesFromSource,
} from '@repo/renderer/render-core/readback/activeTextLayoutSource';

export function createTextGeometryProvider(
  graph: SceneGraphLike,
  source?: TextLayoutSource | null,
): TextGeometryProvider {
  return {
    getTextOutlines(
      nodeId: string,
      occurrence?: TextGeometryOccurrence,
    ): readonly TextOutlineRun[] | null {
      const node = occurrence?.node ?? graph.getNode(nodeId);
      if (!node || !hasComponent(node, 'text')) return null;
      const request = { key: occurrence?.key ?? nodeId, node };
      const laidOut =
        source === undefined
          ? resolveOccurrenceTextOutlinesFromSource(request)
          : (source?.getTextOutlinesForOccurrence?.(request) ?? null);
      if (laidOut === null) return null;
      const paragraphs = flattenTextNode(node, () => 0)?.paragraphs ?? [];
      return laidOut.outlines.map((outline) => ({
        d: outline.d,
        bounds: outline.bounds,
        fills:
          outline.rgba === null
            ? (paragraphs[outline.paragraph]?.spans[outline.span]?.fills ?? [])
            : [solidFill(rgbaOf(outline.rgba))],
      }));
    },
  };
}

/** A straight `0xRRGGBBAA` as RGBA. */
function rgbaOf(packed: number) {
  return {
    r: ((packed >>> 24) & 255) / 255,
    g: ((packed >>> 16) & 255) / 255,
    b: ((packed >>> 8) & 255) / 255,
    a: (packed & 255) / 255,
  };
}
