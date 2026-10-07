/**
 * The product implementation of the engine SVG serializer's `TextGeometryProvider`
 * (X1). The pure `@repo/engine/svg-export` module owns geometry-free serialization;
 * text wrap/line-break geometry is NOT stored on the node, so the serializer takes
 * an injected provider for positioned lines. This is that provider.
 *
 * Positions come only from render-core. A retained node first uses its
 * revision-gated snapshot; when a native cache has not warmed yet, the provider
 * asks the same authority synchronously with the current node payload (the path
 * virtual occurrences already require). Authored run styles are flattened
 * without measurement and zipped to those canonical run spans. If both paths
 * miss, SVG records its existing unpositioned-text degradation instead of
 * fabricating geometry.
 */
import type {
  TextLayoutSource,
  TextLayoutOccurrence,
} from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import type { SceneGraphLike } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import type {
  TextGeometryProvider,
  TextGeometryOccurrence,
  PositionedTextLine,
} from '@repo/engine/svg-export';
import { DEFAULT_FONT_FAMILY } from '@repo/engine/nodes';
import { rgbaToCss } from '@repo/paint';
import { flattenTextNode } from '@repo/renderer/render-core/readback/flattenTextDoc';
import {
  resolveLayoutSnapshotFromSource,
  resolveOccurrenceLayoutSnapshotFromSource,
} from '@repo/renderer/render-core/readback/activeTextLayoutSource';

export function createTextGeometryProvider(
  graph: SceneGraphLike,
  source?: TextLayoutSource | null,
): TextGeometryProvider {
  const readOccurrence = (occurrence: TextLayoutOccurrence) => {
    if (source === undefined)
      return resolveOccurrenceLayoutSnapshotFromSource(occurrence);
    const result = source?.getLayoutSnapshotForOccurrence?.(occurrence);
    return result?.key === occurrence.key && result.node === occurrence.node
      ? result.layout
      : null;
  };
  return {
    getPositionedText(
      nodeId: string,
      occurrence?: TextGeometryOccurrence,
    ): PositionedTextLine[] | null {
      const node = occurrence?.node ?? graph.getNode(nodeId);
      if (!node || !hasComponent(node, 'text')) return null;

      // Native retained snapshots are warmed over async IPC. SVG/plugin export
      // is synchronous, so its first read can legitimately miss that cache.
      // Reuse the payload-in canonical path already required by virtual
      // occurrences; the direct node is the exact materialization being
      // exported and therefore a valid same-call request.
      const layout = occurrence
        ? readOccurrence(occurrence)
        : ((source === undefined
            ? resolveLayoutSnapshotFromSource(nodeId)
            : source?.getLayoutSnapshot(nodeId)) ??
          readOccurrence({ key: nodeId, node }));
      if (layout === null) return null;
      const authored = flattenTextNode(node, () => 0);
      if (authored === undefined) return null;
      const authoredRuns = authored.paragraphs.flatMap(
        (paragraph) => paragraph.spans,
      );

      return layout.lines.map((line) => {
        const runs = line.runs.map((run) => {
          const style = authoredRuns.find(
            (candidate) =>
              candidate.pmStart <= run.pmStart &&
              candidate.pmStart + candidate.text.length >= run.pmEnd,
          );
          const packed = style?.color ?? 0x000000ff;
          const positioned = {
            xOffset: run.inlineOffset ?? 0,
            text: run.text,
            fontFamily: style?.fontFamily ?? DEFAULT_FONT_FAMILY,
            fontSize: style?.fontSize ?? 16,
            fontWeight: style?.fontWeight ?? 400,
            fontStyle: style?.fontStyle ?? ('normal' as const),
            fill: rgbaToCss({
              r: ((packed >>> 24) & 0xff) / 255,
              g: ((packed >>> 16) & 0xff) / 255,
              b: ((packed >>> 8) & 0xff) / 255,
              a: (packed & 0xff) / 255,
            }),
            textDecoration: style?.textDecoration ?? 'none',
          };
          return positioned;
        });

        return {
          x: line.paragraphIndent,
          blockStart: line.blockStart,
          baseline: line.baseline,
          height: line.blockSize,
          runs,
        };
      });
    },
  };
}
