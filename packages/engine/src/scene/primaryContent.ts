import { unionBounds, type Bounds } from '../geometry';
import type { SceneGraphLike } from './SceneGraphLike';
import { visibleVisualBoxes } from './visibleVisualBoxes';

/**
 * Two units belong to one cluster when the gap between their boxes is at most
 * this many times the larger unit's characteristic size (√area). Generous
 * enough that a row of screens spaced a screen apart stays one piece; a sketch
 * dozens of screens away, or a 24×24 marker thousands of units below, does not.
 */
const CLUSTER_GAP_RATIO = 1.5;

/** The part of a page a viewer would call "the work", and the roots that draw it. */
export interface PrimaryContent {
  /** World-space union of the cluster's painted boxes. */
  readonly bounds: Bounds;
  /** The page roots in the cluster, in page order. */
  readonly rootIds: readonly string[];
}

interface Unit {
  readonly rootId: string;
  readonly order: number;
  readonly bounds: Bounds;
  readonly area: number;
  /** How far this unit reaches for a neighbour: `CLUSTER_GAP_RATIO × √area`. */
  readonly reach: number;
}

/**
 * The page's primary content cluster, or `null` when the page paints nothing.
 *
 * Where {@link getVisibleContentBounds} answers "where is everything", this
 * answers "where is the work": a page whose main screens sit next to a far-off
 * sketch, or a stray marker thousands of units away, is framed on the screens.
 *
 * Each visible page root is one unit, measured by what its subtree paints (the
 * same walk `getVisibleContentBounds` uses — an inert component set counts by
 * its painted variants, a hidden root not at all). Units whose axis gap is at
 * most `CLUSTER_GAP_RATIO × max(√areaA, √areaB)` join one cluster, transitively.
 * The cluster with the largest summed unit area wins; a tie goes to the one
 * whose bounds start highest, then leftmost.
 */
export function getPrimaryContent(graph: SceneGraphLike): PrimaryContent | null {
  const units = collectUnits(graph);
  if (units.length === 0) return null;

  const parent = units.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[index] !== root) {
      const next = parent[index]!;
      parent[index] = root;
      index = next;
    }
    return root;
  };
  const join = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[Math.max(rootA, rootB)] = Math.min(rootA, rootB);
  };

  // A pair joins when the gap is within EITHER unit's reach, so it is enough
  // to find, for every unit, the boxes that touch its own reach-expanded box.
  // Sorted by left edge, those lie in a window bounded by the widest box.
  const byLeft = units.map((_, index) => index);
  byLeft.sort((a, b) => units[a]!.bounds.x - units[b]!.bounds.x);
  const lefts = byLeft.map((index) => units[index]!.bounds.x);
  const widest = units.reduce((max, unit) => Math.max(max, unit.bounds.width), 0);
  for (let i = 0; i < units.length; i++) {
    const unit = units[i]!;
    const minX = unit.bounds.x - unit.reach;
    const maxX = unit.bounds.x + unit.bounds.width + unit.reach;
    for (let k = lowerBound(lefts, minX - widest); k < byLeft.length; k++) {
      if (lefts[k]! > maxX) break;
      const j = byLeft[k]!;
      if (j !== i && axisGap(unit.bounds, units[j]!.bounds) <= unit.reach) join(i, j);
    }
  }

  const clusters = new Map<number, Unit[]>();
  units.forEach((unit, index) => {
    const root = find(index);
    const members = clusters.get(root);
    if (members) members.push(unit);
    else clusters.set(root, [unit]);
  });

  let best: { members: Unit[]; area: number; bounds: Bounds } | null = null;
  for (const members of clusters.values()) {
    const area = members.reduce((sum, unit) => sum + unit.area, 0);
    const bounds = unionBounds(members.map((unit) => unit.bounds))!;
    if (
      !best ||
      area > best.area ||
      (area === best.area &&
        (bounds.y < best.bounds.y ||
          (bounds.y === best.bounds.y && bounds.x < best.bounds.x)))
    ) {
      best = { members, area, bounds };
    }
  }

  return {
    bounds: best!.bounds,
    rootIds: best!.members
      .sort((a, b) => a.order - b.order)
      .map((unit) => unit.rootId),
  };
}

function collectUnits(graph: SceneGraphLike): Unit[] {
  const units: Unit[] = [];
  graph.getRootIds().forEach((rootId, order) => {
    const bounds = unionBounds(visibleVisualBoxes(graph, [rootId]));
    if (!bounds) return;
    const area = bounds.width * bounds.height;
    units.push({
      rootId,
      order,
      bounds,
      area,
      reach: CLUSTER_GAP_RATIO * Math.sqrt(area),
    });
  });
  return units;
}

/** `max(0, gapX, gapY)` — how far apart two boxes are along the farther axis. */
function axisGap(a: Bounds, b: Bounds): number {
  const gapX = Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width));
  const gapY = Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height));
  return Math.max(0, gapX, gapY);
}

/** First index whose value is ≥ `target` in an ascending array. */
function lowerBound(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (values[mid]! < target) low = mid + 1;
    else high = mid;
  }
  return low;
}
