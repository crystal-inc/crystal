/** The drawn shape of a vector as lines, for a source without its flattened outline. */
import type { PathVertex, SubPath } from '@repo/engine/nodes';
import type { VectorNetwork } from './decodeVectorNetwork';

interface Point {
  readonly x: number;
  readonly y: number;
}
type Segment = VectorNetwork['segments'][number];

/**
 * The network's lines, each once where that is possible: the regions' outlines, closed, then
 * what no region uses. Lines meeting end to end become one, whichever way each was drawn.
 */
export function vectorNetworkSubPaths(
  { vertices, segments, regions }: VectorNetwork,
  scale: Point = { x: 1, y: 1 },
): SubPath[] {
  const used = new Set<number>();
  const line = (steps: readonly Step[], closed: boolean): SubPath => {
    const points: PathVertex[] = [];
    let handleIn: Point | null = null;
    for (const { index, reversed } of steps) {
      const { start, end, tangentStart, tangentEnd } = segments[index]!;
      points.push(
        vertex(reversed ? end : start, handleIn, [
          reversed ? tangentEnd : tangentStart,
        ]),
      );
      handleIn = scaled(reversed ? tangentStart : tangentEnd);
    }
    if (closed) points[0]!.handleIn = handleIn;
    else points.push(vertex(endOf(steps.at(-1)!), handleIn, []));
    return { vertices: points, closed };
  };
  const scaled = ({ x, y }: Point): Point | null =>
    x === 0 && y === 0 ? null : { x: x * scale.x, y: y * scale.y };
  const vertex = (
    index: number,
    handleIn: Point | null,
    [handleOut]: readonly Point[],
  ): PathVertex => ({
    x: vertices[index]!.x * scale.x,
    y: vertices[index]!.y * scale.y,
    handleIn,
    handleOut: handleOut ? scaled(handleOut) : null,
    vertexType: 'asymmetric',
  });
  const endOf = ({ index, reversed }: Step) =>
    reversed ? segments[index]!.start : segments[index]!.end;

  const subPaths: SubPath[] = [];
  for (const { loops } of regions)
    for (const loop of loops) {
      const steps = wayRound(loop, segments);
      if (!steps) continue;
      for (const index of loop) used.add(index);
      subPaths.push(line(steps, true));
    }

  const meeting = new Map<number, number[]>();
  segments.forEach(({ start, end }, index) => {
    if (used.has(index)) return;
    for (const at of new Set([start, end]))
      if (meeting.has(at)) meeting.get(at)!.push(index);
      else meeting.set(at, [index]);
  });
  const follow = (first: Step, from: number) => {
    const steps = [first];
    used.add(first.index);
    for (;;) {
      const at = endOf(steps.at(-1)!);
      if (at === from) return subPaths.push(line(steps, true));
      // A line goes on only where exactly two meet; a fork starts lines of its own.
      const next =
        meeting.get(at)!.length === 2
          ? meeting.get(at)!.find((index) => !used.has(index))
          : undefined;
      if (next === undefined) return subPaths.push(line(steps, false));
      used.add(next);
      steps.push({ index: next, reversed: segments[next]!.start !== at });
    }
  };
  // Open lines from their ends first, then the closed ones left.
  for (const ends of [true, false])
    for (const [at, indices] of meeting)
      for (const index of indices)
        if (!used.has(index) && (!ends || indices.length !== 2))
          follow({ index, reversed: segments[index]!.start !== at }, at);
  return subPaths;
}

/**
 * An open line as a closed one that goes there and back: a fill, which would close it with a
 * straight line and paint what that encloses, finds nothing in it, and a stroke draws the same.
 */
export function thereAndBack(line: SubPath): SubPath {
  if (line.closed) return line;
  const [first, ...rest] = line.vertices;
  const last = rest.pop();
  if (!first || !last) return line;
  return {
    vertices: [
      { ...first, handleIn: first.handleOut },
      ...rest,
      { ...last, handleOut: last.handleIn },
      ...rest.toReversed().map((vertex) => ({
        ...vertex,
        handleIn: vertex.handleOut,
        handleOut: vertex.handleIn,
      })),
    ],
    closed: true,
  };
}

interface Step {
  readonly index: number;
  /** Walked from its end to its start. */
  readonly reversed: boolean;
}

/** A loop's segments turned to follow one another, or null when they do not close. */
function wayRound(
  loop: readonly number[],
  segments: readonly Segment[],
): Step[] | null {
  const first = segments[loop[0]!];
  if (!first) return null;
  for (const from of new Set([first.start, first.end])) {
    let at = from;
    const steps: Step[] = [];
    for (const index of loop) {
      const { start, end } = segments[index]!;
      if (start !== at && end !== at) break;
      steps.push({ index, reversed: start !== at });
      at = start === at ? end : start;
    }
    if (steps.length === loop.length && at === from) return steps;
  }
  return null;
}

/** How far an arrowhead's arms reach back and aside, in stroke widths, as Figma draws them. */
const ARROW_REACH = 3;

/** The arms Figma draws where a line ends in an arrow. */
export function arrowheads(
  { vertices, segments }: VectorNetwork,
  isArrow: (styleID: number) => boolean,
  strokeWeight: number,
  scale: Point,
): SubPath[] {
  /** The one line ending at each vertex; none where several meet. */
  const lines = new Map<number, Segment | null>();
  for (const segment of segments)
    for (const at of [segment.start, segment.end])
      lines.set(at, lines.has(at) ? null : segment);
  const place = ({ x, y }: Point) => ({ x: x * scale.x, y: y * scale.y });
  return vertices.flatMap((vertex, index) => {
    const line = isArrow(vertex.styleID) && lines.get(index);
    if (!line) return [];
    const [near, end, far] =
      line.start === index
        ? [line.tangentStart, vertices[line.end]!, line.tangentEnd]
        : [line.tangentEnd, vertices[line.start]!, line.tangentStart];
    const tip = place(vertex);
    // The way the line leaves the tip: towards the first point that is not on it.
    const back = [
      near,
      { x: end.x + far.x - vertex.x, y: end.y + far.y - vertex.y },
      { x: end.x - vertex.x, y: end.y - vertex.y },
    ]
      .map(place)
      .find(({ x, y }) => x !== 0 || y !== 0);
    if (!back) return [];
    const reach = (ARROW_REACH * strokeWeight) / Math.hypot(back.x, back.y);
    const arm = (side: 1 | -1): PathVertex => ({
      x: tip.x + (back.x - side * back.y) * reach,
      y: tip.y + (back.y + side * back.x) * reach,
      ...STRAIGHT,
    });
    return [
      { vertices: [arm(1), { ...tip, ...STRAIGHT }, arm(-1)], closed: false },
    ];
  });
}
const STRAIGHT = {
  handleIn: null,
  handleOut: null,
  vertexType: 'straight',
} as const;
