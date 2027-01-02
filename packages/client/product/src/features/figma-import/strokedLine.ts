/**
 * The line of a vector that only has a stroke.
 *
 * Figma stores such a vector twice: as the network of points the designer drew,
 * and as the area its stroke covers. The network stays a line in the engine: it
 * can be edited, keeps its weight when it is resized, and takes a fraction of
 * the points. The area is for what the engine would draw differently.
 */
import { decodeVectorNetwork, type VectorNetwork } from './decodeVectorNetwork';
import type {
  FigmaBlob,
  FigmaNodeChange,
  FigmaVectorData,
} from './parseFigFile';

type Point = { readonly x: number; readonly y: number };

/** The cosine beyond which two sides of a corner count as one straight line:
 *  the join of such a corner is not visible. */
const STRAIGHT = -0.995;
/** Where a pointed corner is cut off; the engine has no setting for it. */
const MITER_LIMIT = 4;
const LINE_CAPS = new Set(['NONE', 'ROUND', 'SQUARE']);
/** What gives a stroke another width, or another shape, along its way. */
const UNEVEN_STROKE_FIELDS = [
  'variableWidthPoints',
  'strokeBrushGuid',
  'dynamicStrokeSettings',
  'scatterStrokeSettings',
  'stretchStrokeSettings',
] as const;

/** Null where the engine would not draw what Figma shows. */
export function strokedLine(
  nc: FigmaNodeChange,
  blobs: readonly FigmaBlob[],
): FigmaVectorData | null {
  const data = nc.vectorData;
  const bytes = blobs[data?.vectorNetworkBlob ?? -1]?.bytes;
  if (!data || !bytes || !isPlainStroke(nc)) return null;
  const network = decodeVectorNetwork(bytes);
  if (!network || !isPlainLine(network, nc)) return null;
  const scaleX = scaleTo(nc.size?.x, data.normalizedSize?.x);
  const scaleY = scaleTo(nc.size?.y, data.normalizedSize?.y);
  const scaled = ({ x, y }: Point) => ({ x: x * scaleX, y: y * scaleY });
  return {
    vertices: network.vertices.map(scaled),
    segments: endToEnd(network.segments).map(
      ({ start, end, tangentStart, tangentEnd }) => ({
        start,
        end,
        tangentStart: isZero(tangentStart) ? undefined : scaled(tangentStart),
        tangentEnd: isZero(tangentEnd) ? undefined : scaled(tangentEnd),
      }),
    ),
  };
}

/** The sides of every open line one after the other, all in one direction: a
 *  file can hold them in any order. Closed lines are followed either way. */
function endToEnd(
  segments: VectorNetwork['segments'],
): VectorNetwork['segments'] {
  const sidesAt = new Map<number, number[]>();
  segments.forEach(({ start, end }, index) => {
    for (const vertex of [start, end]) {
      const sides = sidesAt.get(vertex);
      if (sides) sides.push(index);
      else sidesAt.set(vertex, [index]);
    }
  });
  const taken = new Set<number>();
  const ordered: VectorNetwork['segments'][number][] = [];
  const follow = (from: number): void => {
    let vertex = from;
    for (;;) {
      const index = sidesAt.get(vertex)!.find((side) => !taken.has(side));
      if (index === undefined) return;
      taken.add(index);
      const side = segments[index]!;
      const isForward = side.start === vertex;
      ordered.push(
        isForward
          ? side
          : {
              ...side,
              start: side.end,
              end: side.start,
              tangentStart: side.tangentEnd,
              tangentEnd: side.tangentStart,
            },
      );
      vertex = isForward ? side.end : side.start;
    }
  };
  const isEnd = (vertex: number) => sidesAt.get(vertex)!.length === 1;
  // A line keeps the direction it was drawn in, where its ends tell.
  for (const { start } of segments) if (isEnd(start)) follow(start);
  for (const { end } of segments) if (isEnd(end)) follow(end);
  return [...ordered, ...segments.filter((_, index) => !taken.has(index))];
}

function isPlainStroke(nc: FigmaNodeChange): boolean {
  return (
    (nc.strokeAlign ?? 'CENTER') === 'CENTER' &&
    LINE_CAPS.has(nc.strokeCap ?? 'NONE') &&
    !nc.dashPattern?.length &&
    nc.mask !== true &&
    UNEVEN_STROKE_FIELDS.every((field) => isEmpty(nc[field])) &&
    (nc.strokePaints ?? []).every(({ type }) => type === 'SOLID')
  );
}

/** Whether every end and corner looks the same with the one cap and the one
 *  join a stroke has in the engine. */
function isPlainLine(
  { vertices, segments }: VectorNetwork,
  nc: FigmaNodeChange,
): boolean {
  const styles = new Map(
    nc.vectorData?.styleOverrideTable?.map((style) => [style.styleID, style]),
  );
  const sides = vertices.map((): Point[] => []);
  for (const { start, end, tangentStart, tangentEnd, styleID } of segments) {
    const [from, to] = [vertices[start], vertices[end]];
    if (!from || !to || styles.get(styleID)?.styleIdForStrokeFill) return false;
    const towardsEnd = isZero(tangentStart)
      ? minus(plus(to, tangentEnd), from)
      : tangentStart;
    const towardsStart = isZero(tangentEnd)
      ? minus(plus(from, tangentStart), to)
      : tangentEnd;
    if (isZero(towardsEnd) || isZero(towardsStart)) return false;
    sides[start]!.push(towardsEnd);
    sides[end]!.push(towardsStart);
  }
  return sides.every((around, index) => {
    const style = styles.get(vertices[index]!.styleID);
    const own = { ...nc, ...style };
    if (around.length === 1)
      return (own.strokeCap ?? 'NONE') === (nc.strokeCap ?? 'NONE');
    if (around.length !== 2) return around.length === 0;
    return (
      cosine(around[0]!, around[1]!) < STRAIGHT ||
      ((own.strokeJoin ?? 'MITER') === 'MITER' &&
        (nc.miterLimit ?? MITER_LIMIT) === MITER_LIMIT &&
        !own.cornerRadius)
    );
  });
}

const scaleTo = (size: number | undefined, from: number | undefined) =>
  size !== undefined && from ? size / from : 1;
const isEmpty = (settings: object | undefined) =>
  Object.keys(settings ?? {}).length === 0;
const isZero = ({ x, y }: Point) => x === 0 && y === 0;
const plus = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y });
const minus = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const cosine = (a: Point, b: Point) =>
  (a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y));
