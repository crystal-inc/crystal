import type {
  FigmaBlob,
  FigmaNodeChange,
  FigmaVectorData,
} from './parseFigFile';
import type { PathComponent, PathVertex, SubPath } from '@repo/engine/nodes';
import { arcSubPaths, isArc } from './arcSubPaths';
import { decodeVectorCommands } from './decodeVectorCommands';
import { decodeVectorNetwork } from './decodeVectorNetwork';
import { strokedLine } from './strokedLine';
import {
  arrowheads,
  thereAndBack,
  vectorNetworkSubPaths,
} from './vectorNetwork';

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
 * How the geometry is painted. `'fill'` takes the node's fills and strokes. A
 * stroke-only vector (outline icon) has nothing to fill: it is a `'line'` with
 * the node's strokes, or `'outline'`, the area of its stroke, which we fill with
 * the `strokePaints` instead. `'fill-and-line'` has open lines beside what it
 * fills. `'none'` means no geometry was found.
 */
export type VectorGeometrySource =
  'fill' | 'line' | 'outline' | 'fill-and-line' | 'none';

export interface VectorPath {
  readonly path: PathComponent;
  readonly geometrySource: VectorGeometrySource;
  /** Drawn for the layer's own size, whichever size its component has, as a
   *  `'line'` always is. */
  readonly fitsLayer?: true;
}

/**
 * Resolve a node's vector geometry. Modern `.fig` files don't store the vector
 * network inline. They reference flattened render paths whose `commandsBlob`
 * indexes into the parsed `blobs` array. Resolution order:
 *   1. inline `vectorData` (legacy / synthetic nodes),
 *   2. `fillGeometry` (filled shapes, incl. pre-flattened boolean-op results),
 *   3. the designer's own points, for a stroke-only vector (`strokedLine`),
 *   4. `strokeGeometry`, the area of its stroke, where the line would differ,
 *   5. the shape as it was drawn: a vector network or an arc. Figma's clipboard
 *      leaves the flattened paths out, for the reader to work out itself.
 * Each geometry array may hold several entries (a compound path); their
 * subpaths are concatenated. The returned `geometrySource` tells the caller
 * which paint to apply as the fill.
 */
export function convertVectorPath(
  nc: FigmaNodeChange,
  blobs: FigmaBlob[],
): VectorPath {
  const inline = convertPath(nc.vectorData);
  if (inline.subPaths.length > 0)
    return { path: inline, geometrySource: 'fill' };

  const fromFill = decodeGeometry(nc.fillGeometry, blobs);
  if (fromFill.subPaths.length > 0)
    return { path: fromFill, geometrySource: 'fill' };

  const fromStroke = decodeGeometry(nc.strokeGeometry, blobs);
  if (fromStroke.subPaths.length > 0) {
    const line = convertPath(strokedLine(nc, blobs) ?? undefined);
    return line.subPaths.length > 0
      ? { path: line, geometrySource: 'line' }
      : { path: fromStroke, geometrySource: 'outline' };
  }

  const drawn = drawnNetwork(nc, blobs);
  if (drawn) return drawn;
  if (nc.arcData && nc.size && isArc(nc.arcData))
    return {
      path: { subPaths: arcSubPaths(nc.size, nc.arcData), fillRule: 'evenodd' },
      geometrySource: 'fill',
      fitsLayer: true,
    };

  return {
    path: { subPaths: [], fillRule: 'nonzero' },
    geometrySource: 'none',
  };
}

function drawnNetwork(
  { vectorData, size, strokeCap, strokeWeight }: FigmaNodeChange,
  blobs: FigmaBlob[],
): VectorPath | null {
  const bytes = blobs[vectorData?.vectorNetworkBlob ?? -1]?.bytes;
  const network = bytes && decodeVectorNetwork(bytes);
  if (!network) return null;
  const drawn = vectorData?.normalizedSize;
  const scale = {
    x: size && drawn?.x ? size.x / drawn.x : 1,
    y: size && drawn?.y ? size.y / drawn.y : 1,
  };
  const caps = new Map(
    vectorData?.styleOverrideTable?.map((style) => [
      style.styleID,
      style.strokeCap,
    ]),
  );
  const subPaths = [
    ...vectorNetworkSubPaths(network, scale),
    ...arrowheads(
      network,
      (styleID) => ARROWS.has(caps.get(styleID) ?? strokeCap),
      strokeWeight ?? 1,
      scale,
    ),
  ];
  if (subPaths.length === 0) return null;
  const { regions } = network;
  if (regions.length === 0)
    return {
      path: { subPaths, fillRule: 'nonzero' },
      geometrySource: 'line',
    };
  return {
    path: {
      subPaths: subPaths.map(thereAndBack),
      fillRule: regions.some(({ evenodd }) => evenodd) ? 'evenodd' : 'nonzero',
    },
    geometrySource: subPaths.every(({ closed }) => closed)
      ? 'fill'
      : 'fill-and-line',
    fitsLayer: true,
  };
}
const ARROWS = new Set<string | undefined>([
  'ARROW_LINES',
  'ARROW_EQUILATERAL',
  'TRIANGLE_FILLED',
]);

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

// Figma semantics: tangentStart is the handle vector AT the start vertex
// pointing into the curve (engine: handleOut on that vertex). tangentEnd
// is the handle vector AT the end vertex pointing into the curve (engine:
// handleIn on that vertex). Stored as-is, no negation.
function buildSubPaths(vertices: Vertex[], segments: Segment[]): SubPath[] {
  if (vertices.length === 0 || segments.length === 0) return [];

  // Drop segments that reference out-of-range vertex indices. Without this
  // guard, vertices[bad] is undefined and we'd push { x: undefined, y: undefined }
  // into the engine model: downstream renderer would emit NaN paths.
  const validSegments = segments.filter(
    (s) => vertices[s.start] !== undefined && vertices[s.end] !== undefined,
  );
  if (validSegments.length === 0) return [];

  const used = new Set<number>();
  const adjacent = new Map<number, { edges: number[]; cursor: number }>();
  validSegments.forEach((seg, i) => {
    for (const vertex of [seg.start, seg.end]) {
      const entry = adjacent.get(vertex);
      if (entry) entry.edges.push(i);
      else adjacent.set(vertex, { edges: [i], cursor: 0 });
    }
  });

  const forwardOnly = new Set<number>();
  for (const [vertex, { edges }] of adjacent) {
    if (edges.length !== 2) forwardOnly.add(vertex);
  }
  for (const vertex of forwardOnly) {
    for (const index of adjacent.get(vertex)!.edges) {
      const { start, end } = validSegments[index];
      forwardOnly.add(start);
      forwardOnly.add(end);
    }
  }

  function nextSegment(vertex: number): number | undefined {
    const entry = adjacent.get(vertex)!;
    const { edges } = entry;
    while (entry.cursor < edges.length) {
      const index = edges[entry.cursor++];
      if (used.has(index)) continue;
      if (!forwardOnly.has(vertex) || validSegments[index].start === vertex)
        return index;
    }
  }

  const result: SubPath[] = [];

  for (let seed = 0; seed < validSegments.length; seed++) {
    if (used.has(seed)) continue;

    const chain: PathVertex[] = [];
    const firstVertex = validSegments[seed].start;
    let start = firstVertex;
    let segIdx = seed;
    let pendingHandleIn: { x: number; y: number } | null = null;

    while (true) {
      const seg = validSegments[segIdx];
      used.add(segIdx);
      const reversed = seg.start !== start;
      const end = reversed ? seg.start : seg.end;
      const v = vertices[start];
      chain.push({
        x: v.x,
        y: v.y,
        handleIn: pendingHandleIn,
        handleOut: (reversed ? seg.tangentEnd : seg.tangentStart) ?? null,
        vertexType: 'asymmetric',
      });
      pendingHandleIn = (reversed ? seg.tangentStart : seg.tangentEnd) ?? null;

      if (end === firstVertex) {
        chain[0].handleIn = pendingHandleIn;
        result.push({ vertices: chain, closed: true });
        break;
      }

      const next = nextSegment(end);
      if (next === undefined) {
        const endV = vertices[end];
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
      start = end;
      segIdx = next;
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
