import {
  fontTupleKey,
  scanTextNodeFontUsages,
  type UsedFont,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  resolveInstanceTree,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { GeometryResourcePendingError } from '../../geometry-projection/environment';
import type { LayoutResult } from './types';
import {
  getRegisteredAllSubsets,
  isCodepointCoveredByCmap,
} from './harfbuzzjs/fontRegistry';
import { resolveFallbackFont } from './fonts/resolveFallbackFont';

export type ReadyFont = UsedFont & {
  readonly unicodeRanges?: readonly (readonly [number, number])[];
};

function faceCovers(ready: ReadyFont, codepoint: number): boolean {
  return (
    ready.unicodeRanges === undefined ||
    ready.unicodeRanges.some(
      ([start, end]) => codepoint >= start && codepoint <= end,
    )
  );
}

/** Whether one actual text payload depends on this exact ready face. */
export function textNodeUsesFont(node: BaseNode, ready: ReadyFont): boolean {
  if (!node.components.text) return false;
  const readyKey = fontTupleKey(ready.family, ready.weight, ready.italic);
  return scanTextNodeFontUsages(node).some((used) =>
    used.codepoints.some((codepoint) => {
      if (!faceCovers(ready, codepoint)) return false;
      if (fontTupleKey(used.family, used.weight, used.italic) === readyKey)
        return true;
      if (
        isCodepointCoveredByCmap(
          used.family,
          used.weight,
          used.italic,
          codepoint,
        ) !== false
      )
        return false;
      const fallback = resolveFallbackFont(codepoint, used.weight, used.italic);
      return (
        fallback !== undefined &&
        fallback !== null &&
        fontTupleKey(fallback.family, fallback.weight, fallback.italic) ===
          readyKey
      );
    }),
  );
}

/** Active-scene seeds, including effective text inside resolved instances. */
export function textNodeIdsUsingFont(
  graph: SceneGraphLike,
  ready: ReadyFont,
  resolution?: {
    readonly pageId: string;
    readonly components: ComponentIndexReader;
  },
): string[] {
  const result: string[] = [];
  for (const node of graph.getAllNodes().values()) {
    if (textNodeUsesFont(node, ready)) {
      result.push(node.id);
    } else if (node.components.instance && resolution) {
      const tree = resolveInstanceTree({
        ...resolution,
        graph,
        instanceId: node.id,
      });
      if (tree?.layers.some((layer) => textNodeUsesFont(layer.node, ready)))
        result.push(node.id);
    }
  }
  return result;
}

/** Reject a layout that still depends on browser/system fallback metrics. */
export function assertLayoutFontResourcesReady(layout: LayoutResult): void {
  for (const line of layout.lines) {
    for (const run of line.runs) {
      const italic = run.fontStyle === 'italic';
      const faces = getRegisteredAllSubsets(
        run.fontFamily,
        run.fontWeight,
        italic,
      );
      const ready = Array.from(run.text).every((character) => {
        const codepoint = character.codePointAt(0)!;
        return faces.some(
          (face) =>
            face.unicodeRanges === undefined ||
            face.unicodeRanges.some(
              ([start, end]) => codepoint >= start && codepoint <= end,
            ),
        );
      });
      if (faces.length > 0 && ready) continue;
      throw new GeometryResourcePendingError(
        `font:${run.fontFamily}:${run.fontWeight}:${italic ? 'italic' : 'normal'}`,
      );
    }
  }
}
