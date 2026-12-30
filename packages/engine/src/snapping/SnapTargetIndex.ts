import {
  computeEqualSpacing,
  findSpacingNeighbors,
  type EqualSpacingSegment,
  type EqualSpacingTolerance,
  type SpacingNeighbors,
} from './computeEqualSpacing';
import { equalSpacingCandidates } from './equalSpacingCandidates';
import type { Bounds } from '../geometry/types';
import { X_TARGET_KEYS, Y_TARGET_KEYS } from './constants';
import { collectSnapRelations } from './collectSnapRelations';
import { getSnapPoints } from './getSnapPoints';
import {
  getMovingSnapKeys,
  resolveCandidateSet,
} from './resolveSnapCandidates';
import type {
  SnapCandidate,
  SnapConstraints,
  SnapResult,
  SnapTarget,
  XKey,
  YKey,
} from './types';

interface IndexedLine {
  readonly value: number;
  readonly sourceId: string;
  readonly targetKey: XKey | YKey;
  readonly targetKind: SnapTarget['kind'];
}
function lowerBound(
  lines: readonly IndexedLine[],
  value: number,
  strict = false,
): number {
  let low = 0,
    high = lines.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const candidate = lines[middle]!.value;
    if (candidate < value || (strict && candidate === value)) low = middle + 1;
    else high = middle;
  }
  return low;
}
/** Immutable derived index; replaced by its owning gesture when graph version changes. */
export class SnapTargetIndex {
  private readonly xLines: readonly IndexedLine[];
  private readonly yLines: readonly IndexedLine[];
  private readonly targets: ReadonlyMap<string, SnapTarget>;
  constructor(targets: readonly SnapTarget[]) {
    const x: IndexedLine[] = [];
    const y: IndexedLine[] = [];
    const byId = new Map<string, SnapTarget>();
    for (const target of targets) {
      byId.set(target.id, target);
      const points = getSnapPoints(target.bounds);
      for (const key of X_TARGET_KEYS)
        x.push({
          value: points[key],
          sourceId: target.id,
          targetKey: key,
          targetKind: target.kind,
        });
      for (const key of Y_TARGET_KEYS)
        y.push({
          value: points[key],
          sourceId: target.id,
          targetKey: key,
          targetKind: target.kind,
        });
    }
    this.xLines = x.sort((a, b) => a.value - b.value);
    this.yLines = y.sort((a, b) => a.value - b.value);
    this.targets = byId;
  }

  /**
   * The equal gaps around `bounds`, as `computeEqualSpacing` finds them over
   * every target.
   */
  equalSpacing(
    bounds: Bounds,
    tolerance?: EqualSpacingTolerance,
  ): EqualSpacingSegment[] {
    return computeEqualSpacing(bounds, this.nearestTargets(bounds), tolerance);
  }

  /** `findSpacingNeighbors` over every target, from the sorted index. */
  spacingNeighbors(bounds: Bounds): SpacingNeighbors {
    return findSpacingNeighbors(bounds, this.nearestTargets(bounds));
  }

  /**
   * The targets holding the nearest edge on each side of `bounds`. Searches
   * outwards from each edge in the already sorted index: only the closest
   * overlapping edge on each side can be a spacing neighbour.
   */
  private nearestTargets(bounds: Bounds): SnapTarget[] {
    const nearest: SnapTarget[] = [];
    for (const axis of ['x', 'y'] as const) {
      const lines = axis === 'x' ? this.xLines : this.yLines;
      const start = bounds[axis];
      const end = start + (axis === 'x' ? bounds.width : bounds.height);
      // A touching edge may share its coordinate with an unrelated edge
      // or a centre. Scan every tie before considering a nonzero gap.
      const before = lowerBound(lines, start, true) - 1;
      const after = lowerBound(lines, end);
      if (before < 0 || after === lines.length) continue;
      const cross = axis === 'x' ? 'y' : 'x';
      const size = axis === 'x' ? 'height' : 'width';
      for (const step of [-1, 1]) {
        for (
          let i = step < 0 ? before : after;
          i >= 0 && i < lines.length;
          i += step
        ) {
          const line = lines[i]!;
          if (line.targetKey === 'centerX' || line.targetKey === 'centerY')
            continue;
          const target = this.targets.get(line.sourceId)!;
          const box = target.bounds;
          if (
            box[cross] > bounds[cross] + bounds[size] ||
            box[cross] + box[size] < bounds[cross]
          )
            continue;
          // A facing edge always counts; the same-side edge only of a target
          // that encloses the box along the axis (`findSpacingNeighbors`).
          const facing =
            step < 0
              ? line.targetKey === 'right' || line.targetKey === 'bottom'
              : line.targetKey === 'left' || line.targetKey === 'top';
          const along = axis === 'x' ? box.x : box.y;
          const length = axis === 'x' ? box.width : box.height;
          if (!facing && (along > start || along + length < end)) continue;
          nearest.push(target);
          break;
        }
      }
    }
    return nearest;
  }

  compute(
    bounds: Bounds,
    threshold: number,
    constraints?: SnapConstraints,
  ): SnapResult {
    const points = getSnapPoints(bounds);
    const candidates: SnapCandidate[] = [];
    for (const axis of ['x', 'y'] as const) {
      const lines = axis === 'x' ? this.xLines : this.yLines;
      for (const movingKey of getMovingSnapKeys(axis, constraints)) {
        const value = points[movingKey];
        for (
          let i = lowerBound(lines, value - threshold);
          i < lines.length;
          i++
        ) {
          const line = lines[i]!;
          if (line.value > value + threshold) break;
          const offset = line.value - value;
          candidates.push({
            axis,
            value: line.value,
            offset,
            delta: Math.abs(offset),
            sourceId: line.sourceId,
            movingKey,
            targetKey: line.targetKey,
            targetKind: line.targetKind,
          });
        }
      }
    }
    const neighborsOf = (box: Bounds) => this.spacingNeighbors(box);
    candidates.push(
      ...equalSpacingCandidates(bounds, threshold, constraints, neighborsOf),
    );
    const decision = resolveCandidateSet(
      bounds,
      candidates,
      constraints,
      neighborsOf,
    );
    const final = {
      ...bounds,
      x: bounds.x + decision.dx,
      y: bounds.y + decision.dy,
    };
    return {
      x: final.x,
      y: final.y,
      guides: collectSnapRelations(final, this.targets, decision),
    };
  }
}
