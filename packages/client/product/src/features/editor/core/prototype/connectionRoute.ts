import type { Bounds, Point } from '@repo/engine/geometry';

export type ConnectionSide = 'left' | 'right' | 'top' | 'bottom';

/** The curve a prototype connection is drawn along, in surface px. */
export interface ConnectionRoute {
  readonly start: Point;
  readonly startSide: ConnectionSide;
  readonly end: Point;
  readonly endSide: ConnectionSide;
  readonly c1: Point;
  readonly c2: Point;
  /** The cubic as an SVG path. */
  readonly path: string;
  /** The curve's midpoint, where a label sits. */
  readonly mid: Point;
  /** The arrowhead at `end`, as SVG polygon points. */
  readonly arrow: string;
}

/** How far a control point reaches out of its edge, in px. */
const MIN_REACH = 32;
const MAX_REACH = 160;
const ARROW_LENGTH = 8;
const ARROW_HALF_WIDTH = 4.5;

const NORMAL: Record<ConnectionSide, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

function edgeMidpoint(box: Bounds, side: ConnectionSide): Point {
  switch (side) {
    case 'left':
      return { x: box.x, y: box.y + box.height / 2 };
    case 'right':
      return { x: box.x + box.width, y: box.y + box.height / 2 };
    case 'top':
      return { x: box.x + box.width / 2, y: box.y };
    case 'bottom':
      return { x: box.x + box.width / 2, y: box.y + box.height };
  }
}

/**
 * Which edges a connection leaves and enters by. A target wholly to one side
 * is reached sideways (out of the facing edge, into the edge facing back); a
 * target stacked above or below is reached vertically; a target that overlaps
 * the source on both axes (the source sits on it) is reached by a loop that
 * leaves and re-enters on the right.
 */
export function connectionSides(
  source: Bounds,
  target: Bounds,
): { start: ConnectionSide; end: ConnectionSide } {
  if (target.x >= source.x + source.width)
    return { start: 'right', end: 'left' };
  if (target.x + target.width <= source.x)
    return { start: 'left', end: 'right' };
  if (target.y >= source.y + source.height)
    return { start: 'bottom', end: 'top' };
  if (target.y + target.height <= source.y)
    return { start: 'top', end: 'bottom' };
  return { start: 'right', end: 'right' };
}

function cubicAt(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

const round = (value: number) => Math.round(value * 100) / 100;

/** The arrowhead pointing along `direction`, its tip on `tip`. */
function arrowhead(tip: Point, direction: Point): string {
  const length = Math.hypot(direction.x, direction.y) || 1;
  const ux = direction.x / length;
  const uy = direction.y / length;
  const baseX = tip.x - ux * ARROW_LENGTH;
  const baseY = tip.y - uy * ARROW_LENGTH;
  const left = {
    x: baseX - uy * ARROW_HALF_WIDTH,
    y: baseY + ux * ARROW_HALF_WIDTH,
  };
  const right = {
    x: baseX + uy * ARROW_HALF_WIDTH,
    y: baseY - ux * ARROW_HALF_WIDTH,
  };
  return [tip, left, right]
    .map(({ x, y }) => `${round(x)},${round(y)}`)
    .join(' ');
}

/** A cubic from `start` (leaving along `startSide`) to `end` (entering against `endSide`). */
export function routeBetweenPoints(
  start: Point,
  startSide: ConnectionSide,
  end: Point,
  endSide: ConnectionSide | null,
): ConnectionRoute {
  const reach = Math.min(
    MAX_REACH,
    Math.max(MIN_REACH, Math.hypot(end.x - start.x, end.y - start.y) * 0.4),
  );
  const out = NORMAL[startSide];
  const c1 = { x: start.x + out.x * reach, y: start.y + out.y * reach };
  // A free end (a connection being dragged) is approached straight from c1.
  const inward = endSide
    ? NORMAL[endSide]
    : { x: c1.x - end.x, y: c1.y - end.y };
  const inLength = endSide ? 1 : Math.hypot(inward.x, inward.y) || 1;
  const endReach = endSide ? reach : Math.min(reach, inLength / 2);
  const c2 = {
    x: end.x + (inward.x / inLength) * endReach,
    y: end.y + (inward.y / inLength) * endReach,
  };
  const mid = cubicAt(start, c1, c2, end, 0.5);
  return {
    start,
    startSide,
    end,
    endSide: endSide ?? startSide,
    c1,
    c2,
    path: `M ${round(start.x)} ${round(start.y)} C ${round(c1.x)} ${round(c1.y)}, ${round(c2.x)} ${round(c2.y)}, ${round(end.x)} ${round(end.y)}`,
    mid,
    arrow: arrowhead(end, { x: end.x - c2.x, y: end.y - c2.y }),
  };
}

/** A point on `side` of `box`, `offset` px from its midpoint along the edge. */
function edgePoint(box: Bounds, side: ConnectionSide, offset: number): Point {
  const mid = edgeMidpoint(box, side);
  return side === 'left' || side === 'right'
    ? { x: mid.x, y: mid.y + offset }
    : { x: mid.x + offset, y: mid.y };
}

/**
 * The connection from a source element's box to a target screen's box,
 * entering the target `endOffset` px from the middle of its edge (see
 * {@link fanOutOffsets}).
 */
export function routeConnection(
  source: Bounds,
  target: Bounds,
  endOffset = 0,
): ConnectionRoute {
  const sides = connectionSides(source, target);
  return routeBetweenPoints(
    edgeMidpoint(source, sides.start),
    sides.start,
    edgePoint(target, sides.end, endOffset),
    sides.end,
  );
}

/** How far apart connections entering one edge of a screen land, in px. */
export const FAN_SPACING = 12;

/**
 * Where each of `count` connections entering one edge of `length` px lands,
 * as offsets from the edge's midpoint: `FAN_SPACING` apart and centred, closer
 * together when the edge is too short to hold them all (they stay on it).
 */
export function fanOutOffsets(count: number, length: number): number[] {
  if (count <= 1) return count === 1 ? [0] : [];
  const spacing = Math.min(FAN_SPACING, Math.max(0, length) / (count + 1));
  const first = (-(count - 1) / 2) * spacing;
  return Array.from({ length: count }, (_, i) => first + i * spacing);
}

/** One connection to lay out: its element, its screen and who the screen is. */
export interface ConnectionToRoute {
  readonly key: string;
  readonly source: Bounds;
  readonly target: Bounds;
  /** The target's identity: connections to one screen fan out together. */
  readonly targetId: string;
}

/**
 * Route every connection, fanning out the ones that enter the same edge of
 * the same screen instead of stacking them on one point. Along the edge they
 * keep the order of their sources (top to bottom, left to right), so the
 * fanned curves do not cross where they land.
 */
export function layoutConnectionRoutes(
  connections: readonly ConnectionToRoute[],
): Map<string, ConnectionRoute> {
  const groups = new Map<
    string,
    { side: ConnectionSide; target: Bounds; members: ConnectionToRoute[] }
  >();
  for (const connection of connections) {
    const side = connectionSides(connection.source, connection.target).end;
    const groupKey = `${connection.targetId}\u0000${side}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = { side, target: connection.target, members: [] };
      groups.set(groupKey, group);
    }
    group.members.push(connection);
  }
  const routes = new Map<string, ConnectionRoute>();
  for (const { side, target, members } of groups.values()) {
    const vertical = side === 'left' || side === 'right';
    const along = (box: Bounds) =>
      vertical ? box.y + box.height / 2 : box.x + box.width / 2;
    const ordered = [...members].sort(
      (a, b) => along(a.source) - along(b.source) || (a.key < b.key ? -1 : 1),
    );
    const offsets = fanOutOffsets(
      ordered.length,
      vertical ? target.height : target.width,
    );
    ordered.forEach((connection, i) =>
      routes.set(
        connection.key,
        routeConnection(connection.source, connection.target, offsets[i]),
      ),
    );
  }
  return routes;
}

/** Where the connect handle of a selected box sits: the middle of its right edge. */
export function connectHandlePoint(box: Bounds): Point {
  return edgeMidpoint(box, 'right');
}

/**
 * The curve lies wholly beyond one edge of the surface — its control hull
 * does, and a cubic never leaves its hull — so drawing it would show nothing.
 */
export function routeOffSurface(
  route: ConnectionRoute,
  width: number,
  height: number,
): boolean {
  const xs = [route.start.x, route.c1.x, route.c2.x, route.end.x];
  const ys = [route.start.y, route.c1.y, route.c2.y, route.end.y];
  return (
    Math.max(...xs) < 0 ||
    Math.min(...xs) > width ||
    Math.max(...ys) < 0 ||
    Math.min(...ys) > height
  );
}
