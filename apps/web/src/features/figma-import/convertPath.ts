import type { FigmaVectorData } from './parseFigFile';
import type { PathComponent, PathVertex, SubPath } from '@repo/engine/nodes';

type Segment = NonNullable<FigmaVectorData['segments']>[number];
type Vertex = NonNullable<FigmaVectorData['vertices']>[number];

export function convertPath(vd: FigmaVectorData | undefined): PathComponent {
  if (!vd || !vd.vertices || !vd.segments) {
    return { subPaths: [], fillRule: 'nonzero' };
  }
  return {
    subPaths: buildSubPaths(vd.vertices, vd.segments),
    fillRule: inferFillRule(vd.regions),
  };
}

// v1 walker assumption: segments are authored in chain order, each subpath
// starts at the first unwalked segment, and the next segment is found by
// matching seg.end → next.start. Branching or reverse-order segments will
// be chopped into separate subpaths — visually correct edges, possibly
// wrong closure.
//
// Figma semantics: tangentStart is the handle vector AT the start vertex
// pointing into the curve (engine: handleOut on that vertex). tangentEnd
// is the handle vector AT the end vertex pointing into the curve (engine:
// handleIn on that vertex). Stored as-is, no negation.
function buildSubPaths(vertices: Vertex[], segments: Segment[]): SubPath[] {
  if (vertices.length === 0 || segments.length === 0) return [];

  // Drop segments that reference out-of-range vertex indices. Without this
  // guard, vertices[bad] is undefined and we'd push { x: undefined, y: undefined }
  // into the engine model — downstream renderer would emit NaN paths.
  const validSegments = segments.filter(
    (s) => vertices[s.start] !== undefined && vertices[s.end] !== undefined,
  );
  if (validSegments.length === 0) return [];

  const used = new Set<number>();
  const segsByStart = new Map<number, number[]>();
  validSegments.forEach((seg, i) => {
    const list = segsByStart.get(seg.start) ?? [];
    list.push(i);
    segsByStart.set(seg.start, list);
  });

  const result: SubPath[] = [];

  for (let seed = 0; seed < validSegments.length; seed++) {
    if (used.has(seed)) continue;

    const chain: PathVertex[] = [];
    const firstVertex = validSegments[seed].start;
    let segIdx = seed;
    let pendingHandleIn: { x: number; y: number } | null = null;

    while (true) {
      const seg = validSegments[segIdx];
      used.add(segIdx);
      const v = vertices[seg.start];
      chain.push({
        x: v.x,
        y: v.y,
        handleIn: pendingHandleIn,
        handleOut: seg.tangentStart ?? null,
        vertexType: 'asymmetric',
      });
      pendingHandleIn = seg.tangentEnd ?? null;

      if (seg.end === firstVertex) {
        chain[0].handleIn = pendingHandleIn;
        result.push({ vertices: chain, closed: true });
        break;
      }

      const candidates = (segsByStart.get(seg.end) ?? []).filter((i) => !used.has(i));
      if (candidates.length === 0) {
        const endV = vertices[seg.end];
        chain.push({
          x: endV.x,
          y: endV.y,
          handleIn: pendingHandleIn,
          handleOut: null,
          vertexType: 'asymmetric',
        });
        result.push({ vertices: chain, closed: false });
        break;
      }
      segIdx = candidates[0];
    }
  }

  return result;
}

function inferFillRule(regions: FigmaVectorData['regions']): 'nonzero' | 'evenodd' {
  if (!regions || regions.length === 0) return 'nonzero';
  return regions.some((r) => r.windingRule === 'EVENODD') ? 'evenodd' : 'nonzero';
}
