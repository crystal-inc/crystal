import type { Bounds } from '../geometry/types';
import { X_TARGET_KEYS, Y_TARGET_KEYS } from './constants';
import { getSnapPoints, type SnapPoints } from './getSnapPoints';
import type {
  SnapAxis,
  SnapCandidate,
  SnapLine,
  SnapResult,
  SnapTarget,
} from './types';

interface IndexedLine {
  readonly value: number;
  readonly sourceId: string;
  readonly targetOrder: number;
  readonly lineOrder: number;
}

interface IndexedCandidate extends SnapCandidate {
  readonly targetOrder: number;
  readonly movingOrder: number;
  readonly lineOrder: number;
}

const candidateOrder = (a: IndexedCandidate, b: IndexedCandidate): number =>
  a.targetOrder - b.targetOrder ||
  a.movingOrder - b.movingOrder ||
  a.lineOrder - b.lineOrder;

function firstAtOrAbove(lines: readonly IndexedLine[], value: number): number {
  let low = 0;
  let high = lines.length;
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
  const keys = axis === 'x' ? X_TARGET_KEYS : Y_TARGET_KEYS;
  const lines: IndexedLine[] = [];
  for (let targetOrder = 0; targetOrder < targets.length; targetOrder += 1) {
    const target = targets[targetOrder]!;
    const points = getSnapPoints(target.bounds);
    for (let lineOrder = 0; lineOrder < keys.length; lineOrder += 1) {
      const key = keys[lineOrder]!;
      lines.push({
        value: points[key],
        sourceId: target.id,
        targetOrder,
        lineOrder,
      });
    }
  }
  return lines.sort(
    (a, b) =>
      a.value - b.value ||
      a.targetOrder - b.targetOrder ||
      a.lineOrder - b.lineOrder,
  );
}

function candidatesNear(
  axis: SnapAxis,
  lines: readonly IndexedLine[],
  movingPoints: SnapPoints,
  threshold: number,
): IndexedCandidate[] {
  const keys = axis === 'x' ? X_TARGET_KEYS : Y_TARGET_KEYS;
  const candidates: IndexedCandidate[] = [];
  for (let movingOrder = 0; movingOrder < keys.length; movingOrder += 1) {
    const movingValue = movingPoints[keys[movingOrder]!];
    const start = firstAtOrAbove(lines, movingValue - threshold);
    for (let index = start; index < lines.length; index += 1) {
      const line = lines[index]!;
      if (line.value > movingValue + threshold) break;
      candidates.push({
        axis,
        value: line.value,
        delta: Math.abs(movingValue - line.value),
        offset: line.value - movingValue,
        sourceId: line.sourceId,
        targetOrder: line.targetOrder,
        movingOrder,
        lineOrder: line.lineOrder,
      });
    }
  }
  return candidates.sort(candidateOrder);
}

function bestCandidate(
  candidates: readonly IndexedCandidate[],
): IndexedCandidate | null {
  let best: IndexedCandidate | null = null;
  for (const candidate of candidates) {
    if (best === null || candidate.delta < best.delta) best = candidate;
  }
  return best;
}

function appendGuides(
  guides: SnapLine[],
  candidates: readonly IndexedCandidate[],
  best: IndexedCandidate | null,
): void {
  if (best === null) return;
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.delta !== best.delta || candidate.offset !== best.offset)
      continue;
    const key = `${candidate.value}:${candidate.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    guides.push({
      axis: candidate.axis,
      value: candidate.value,
      sourceId: candidate.sourceId,
    });
  }
}

/** Immutable per-gesture index for snapping moving bounds to a stable target set. */
export class SnapTargetIndex {
  private readonly xLines: readonly IndexedLine[];
  private readonly yLines: readonly IndexedLine[];

  constructor(targets: readonly SnapTarget[]) {
    this.xLines = buildLines(targets, 'x');
    this.yLines = buildLines(targets, 'y');
  }

  compute(movingBounds: Bounds, threshold: number): SnapResult {
    const movingPoints = getSnapPoints(movingBounds);
    const xCandidates = candidatesNear(
      'x',
      this.xLines,
      movingPoints,
      threshold,
    );
    const yCandidates = candidatesNear(
      'y',
      this.yLines,
      movingPoints,
      threshold,
    );
    const bestX = bestCandidate(xCandidates);
    const bestY = bestCandidate(yCandidates);
    const guides: SnapLine[] = [];
    appendGuides(guides, xCandidates, bestX);
    appendGuides(guides, yCandidates, bestY);
    return {
      x: movingBounds.x + (bestX?.offset ?? 0),
      y: movingBounds.y + (bestY?.offset ?? 0),
      guides,
    };
  }
}
