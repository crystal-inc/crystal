import type {
  FigmaBlob,
  FigmaNodeChange,
  FigmaVectorData,
} from './parseFigFile';
import type { PathComponent, PathVertex, SubPath } from '@repo/engine/nodes';
import { decodeVectorCommands } from './decodeVectorCommands';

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

type GeometryEntry = { commandsBlob?: number; windingRule?: string };

/**
 * Which paint should fill the decoded geometry. `fillGeometry` is filled with
 * the node's `fillPaints`; a stroke-only vector (outline icon) has only
 * `strokeGeometry` — an already-outlined region — which we fill with the
 * `strokePaints` instead. `'none'` means no blob geometry was found.
 */
export type VectorGeometrySource = 'fill' | 'stroke' | 'none';

/**
 * Resolve a node's vector geometry. Modern `.fig` files don't store the vector
 * network inline — they reference flattened render paths whose `commandsBlob`
 * indexes into the parsed `blobs` array. Resolution order:
 *   1. inline `vectorData` (legacy / synthetic nodes),
 *   2. `fillGeometry` (filled shapes, incl. pre-flattened boolean-op results),
 *   3. `strokeGeometry` (stroke-only outline icons).
 * Each geometry array may hold several entries (a compound path); their
 * subpaths are concatenated. The returned `geometrySource` tells the caller
 * which paint to apply as the fill.
 */
export function convertVectorPath(
  nc: FigmaNodeChange,
  blobs: FigmaBlob[],
): { path: PathComponent; geometrySource: VectorGeometrySource } {
  const inline = convertPath(nc.vectorData);
  if (inline.subPaths.length > 0)
    return { path: inline, geometrySource: 'fill' };

  const fromFill = decodeGeometry(nc.fillGeometry, blobs);
  if (fromFill.subPaths.length > 0)
    return { path: fromFill, geometrySource: 'fill' };

  const fromStroke = decodeGeometry(nc.strokeGeometry, blobs);
  if (fromStroke.subPaths.length > 0)
    return { path: fromStroke, geometrySource: 'stroke' };

  return {
    path: { subPaths: [], fillRule: 'nonzero' },
    geometrySource: 'none',
  };
}

function decodeGeometry(
  geometry: GeometryEntry[] | undefined,
  blobs: FigmaBlob[],
): PathComponent {
  if (!geometry || geometry.length === 0)
    return { subPaths: [], fillRule: 'nonzero' };
  const subPaths: SubPath[] = [];
  let evenodd = false;
  for (const g of geometry) {
    if (g.windingRule === 'EVENODD') evenodd = true;
    const idx = g.commandsBlob;
    if (idx == null) continue;
    const bytes = blobs[idx]?.bytes;
    if (!bytes) continue;
    subPaths.push(...decodeVectorCommands(bytes));
  }
  return { subPaths, fillRule: evenodd ? 'evenodd' : 'nonzero' };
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

      const candidates = (segsByStart.get(seg.end) ?? []).filter(
        (i) => !used.has(i),
      );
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

function inferFillRule(
  regions: FigmaVectorData['regions'],
): 'nonzero' | 'evenodd' {
  if (!regions || regions.length === 0) return 'nonzero';
  return regions.some((r) => r.windingRule === 'EVENODD')
    ? 'evenodd'
    : 'nonzero';
}
