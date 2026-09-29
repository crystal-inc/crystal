import type { Bounds } from '../geometry/types';
import { X_TARGET_KEYS, Y_TARGET_KEYS } from './constants';
import { collectSnapRelations } from './collectSnapRelations';
import { getSnapPoints } from './getSnapPoints';
import {
  getMovingSnapKeys,
  resolveCandidateSet,
} from './resolveSnapCandidates';
import type {
  SnapAxis,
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
function firstAtOrAbove(lines: readonly IndexedLine[], value: number): number {
  let low = 0,
    high = lines.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (lines[middle]!.value < value) low = middle + 1;
    else high = middle;
  }
  return low;
}
function buildLines(
  targets: readonly SnapTarget[],
  axis: SnapAxis,
): IndexedLine[] {
  return targets
    .flatMap((target) => {
      const points = getSnapPoints(target.bounds);
      return (axis === 'x' ? X_TARGET_KEYS : Y_TARGET_KEYS).map(
        (targetKey) => ({
          value: points[targetKey],
          sourceId: target.id,
          targetKey,
          targetKind: target.kind,
        }),
      );
    })
    .sort((a, b) => a.value - b.value);
}
/** Immutable derived index; replaced by its owning gesture when graph version changes. */
export class SnapTargetIndex {
  private readonly xLines: readonly IndexedLine[];
  private readonly yLines: readonly IndexedLine[];
  private readonly targets: ReadonlyMap<string, SnapTarget>;
  constructor(targets: readonly SnapTarget[]) {
    this.xLines = buildLines(targets, 'x');
    this.yLines = buildLines(targets, 'y');
    this.targets = new Map(targets.map((target) => [target.id, target]));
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
          let i = firstAtOrAbove(lines, value - threshold);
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
    const decision = resolveCandidateSet(bounds, candidates, constraints);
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
