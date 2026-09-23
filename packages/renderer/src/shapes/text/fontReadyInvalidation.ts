import {
  fontTupleKey,
  scanTextNodeFontUsages,
  type UsedFont,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { GeometryResourcePendingError } from '../../geometry-projection/environment';
import type { LayoutResult } from './types';
import {
  getRegisteredAllSubsets,
  isCodepointCoveredByCmap,
} from './harfbuzzjs/fontRegistry';
import { resolveFallbackFont } from './fonts/resolveFallbackFont';

type ReadyFont = UsedFont & {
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

/** Exact text-node seeds whose authored runs depend on a newly ready face. */
export function textNodeIdsUsingFont(
  graph: SceneGraphLike,
  ready: ReadyFont,
): string[] {
  const readyKey = fontTupleKey(ready.family, ready.weight, ready.italic);
  const result: string[] = [];
  for (const node of graph.getAllNodes().values()) {
    if (!node.components.text) continue;
    if (
      scanTextNodeFontUsages(node).some((used) =>
        used.codepoints.some((codepoint) => {
          if (!faceCovers(ready, codepoint)) return false;
          if (fontTupleKey(used.family, used.weight, used.italic) === readyKey) {
            return true;
          }
          if (
            isCodepointCoveredByCmap(
              used.family,
              used.weight,
              used.italic,
              codepoint,
            ) !== false
          ) {
            return false;
          }
          const fallback = resolveFallbackFont(
            codepoint,
            used.weight,
            used.italic,
          );
          if (!fallback) return false;
          return (
            fontTupleKey(
              fallback.family,
              fallback.weight,
              fallback.italic,
            ) === readyKey
          );
        }),
      )
    ) {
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
