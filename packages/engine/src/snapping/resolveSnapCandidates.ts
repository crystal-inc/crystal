import type { Bounds } from '../geometry/types';
import { X_TARGET_KEYS, Y_TARGET_KEYS } from './constants';
import { getSnapPoints } from './getSnapPoints';
import { findSpacingNeighbors } from './computeEqualSpacing';
import {
  equalSpacingCandidates,
  isCentredBetweenNeighbors,
  type SpacingNeighborsOf,
} from './equalSpacingCandidates';
import type {
  SnapAxis,
  SnapCandidate,
  SnapConstraints,
  SnapCornerMatch,
  SnapDecision,
  SnapTarget,
  XKey,
  YKey,
} from './types';

export function getMovingSnapKeys(
  axis: SnapAxis,
  constraints?: SnapConstraints,
): readonly (XKey | YKey)[] {
  if (constraints?.allowedAxes && !constraints.allowedAxes.includes(axis))
    return [];
  const free = constraints?.freeEdges;
  if (!free) return axis === 'x' ? X_TARGET_KEYS : Y_TARGET_KEYS;
  const keys: (XKey | YKey)[] = [];
  if (axis === 'x') {
    if (free.left) keys.push('left');
    if (free.right) keys.push('right');
    if (free.left && free.right) keys.push('centerX');
  } else {
    if (free.top) keys.push('top');
    if (free.bottom) keys.push('bottom');
    if (free.top && free.bottom) keys.push('centerY');
  }
  return keys;
}

const keyOrder = ['left', 'right', 'centerX', 'top', 'bottom', 'centerY'];
function stableOrder(a: SnapCandidate, b: SnapCandidate): number {
  return (
    // An aligned edge wins an exact tie: its guide explains the position.
    Number(a.equalSpacing === true) - Number(b.equalSpacing === true) ||
    (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0) ||
    keyOrder.indexOf(a.movingKey) - keyOrder.indexOf(b.movingKey) ||
    keyOrder.indexOf(a.targetKey) - keyOrder.indexOf(b.targetKey)
  );
}

/**
 * Both direct and indexed queries feed this one ranker. With `neighborsOf`,
 * an equal-gap winner stands only if the box is still centred between its
 * neighbours where it lands on both axes; otherwise it is dropped and the
 * move ranked again without it.
 */
export function resolveCandidateSet(
  bounds: Bounds,
  candidates: readonly SnapCandidate[],
  constraints?: SnapConstraints,
  neighborsOf?: SpacingNeighborsOf,
): SnapDecision {
  const decision = rankCandidateSet(bounds, candidates, constraints);
  if (!neighborsOf || !decision.matches.some((m) => m.equalSpacing))
    return decision;
  const landed = {
    ...bounds,
    x: bounds.x + decision.dx,
    y: bounds.y + decision.dy,
  };
  const around = neighborsOf(landed);
  const stale = decision.matches.filter(
    (match) =>
      match.equalSpacing &&
      !isCentredBetweenNeighbors(landed, match.axis, around),
  );
  if (stale.length === 0) return decision;
  return resolveCandidateSet(
    bounds,
    candidates.filter((candidate) => !stale.includes(candidate)),
    constraints,
    neighborsOf,
  );
}

function rankCandidateSet(
  bounds: Bounds,
  candidates: readonly SnapCandidate[],
  constraints?: SnapConstraints,
): SnapDecision {
  const points = getSnapPoints(bounds);
  let bestX: SnapCandidate | null = null;
  let bestY: SnapCandidate | null = null;
  const cornerAxes = new Map<
    string,
    { x: SnapCandidate[]; y: SnapCandidate[] }
  >();
  const admissible = candidates.filter((candidate) => {
    const free = constraints?.freeEdges;
    if (!free || candidate.movingKey.startsWith('center')) return true;
    const horizontal = candidate.axis === 'x';
    const extent = horizontal ? bounds.width : bounds.height;
    const both = horizontal ? free.left && free.right : free.top && free.bottom;
    const sign =
      candidate.movingKey === 'left' || candidate.movingKey === 'top' ? -1 : 1;
    const nextExtent = extent + candidate.offset * sign * (both ? 2 : 1);
    const minimum = horizontal
      ? constraints?.minimumSize?.width
      : constraints?.minimumSize?.height;
    if (nextExtent <= 0 || nextExtent < (minimum ?? 0)) return false;
    if (constraints?.resizeCoupling === 'uniform' && extent > 0) {
      const other = horizontal ? bounds.height : bounds.width;
      const otherMinimum = horizontal
        ? constraints.minimumSize?.height
        : constraints.minimumSize?.width;
      if ((other * nextExtent) / extent < (otherMinimum ?? 0)) return false;
    }
    return true;
  });
  for (const candidate of admissible) {
    const best = candidate.axis === 'x' ? bestX : bestY;
    if (
      !best ||
      candidate.delta < best.delta ||
      (candidate.delta === best.delta && stableOrder(candidate, best) < 0)
    ) {
      if (candidate.axis === 'x') bestX = candidate;
      else bestY = candidate;
    }
    if (
      candidate.targetKind !== 'frame' ||
      candidate.movingKey.startsWith('center') ||
      candidate.targetKey.startsWith('center')
    )
      continue;
    let axes = cornerAxes.get(candidate.sourceId);
    if (!axes) {
      axes = { x: [], y: [] };
      cornerAxes.set(candidate.sourceId, axes);
    }
    axes[candidate.axis].push(candidate);
  }
  let corner: SnapCornerMatch | null = null;
  let cornerX: SnapCandidate | null = null;
  let cornerY: SnapCandidate | null = null;
  let bestDistance = Infinity;
  for (const axes of cornerAxes.values()) {
    for (const x of axes.x)
      for (const y of axes.y) {
        if (constraints?.resizeCoupling === 'uniform') {
          const free = constraints.freeEdges;
          const widthDelta =
            x.offset *
            (x.movingKey === 'left' ? -1 : 1) *
            (free?.left && free.right ? 2 : 1);
          const heightDelta =
            y.offset *
            (y.movingKey === 'top' ? -1 : 1) *
            (free?.top && free.bottom ? 2 : 1);
          if (
            !bounds.width ||
            !bounds.height ||
            Math.abs(widthDelta / bounds.width - heightDelta / bounds.height) >
              1e-6
          )
            continue;
        }
        const distance = x.offset * x.offset + y.offset * y.offset;
        const tie = cornerX
          ? stableOrder(x, cornerX) || stableOrder(y, cornerY!)
          : -1;
        if (distance > bestDistance || (distance === bestDistance && tie >= 0))
          continue;
        bestDistance = distance;
        cornerX = x;
        cornerY = y;
        corner = {
          sourceId: x.sourceId,
          movingPoint: { x: points[x.movingKey], y: points[y.movingKey] },
          targetPoint: { x: x.value, y: y.value },
          dx: x.offset,
          dy: y.offset,
        };
      }
  }
  const dx = corner?.dx ?? bestX?.offset ?? 0;
  const dy = corner?.dy ?? bestY?.offset ?? 0;
  const matches = admissible
    .filter((candidate) => {
      const winner =
        candidate.axis === 'x' ? (cornerX ?? bestX) : (cornerY ?? bestY);
      return (
        winner !== null &&
        candidate.offset === (candidate.axis === 'x' ? dx : dy)
      );
    })
    .sort(stableOrder);
  const primary = [cornerX ?? bestX, cornerY ?? bestY].filter(
    (candidate): candidate is SnapCandidate => candidate !== null,
  );
  return {
    dx,
    dy,
    matches: [
      ...primary,
      ...matches.filter((candidate) => !primary.includes(candidate)),
    ],
    corner,
  };
}

export function resolveSnapCandidates(
  bounds: Bounds,
  targets: readonly SnapTarget[],
  threshold: number,
  constraints?: SnapConstraints,
): SnapDecision {
  const moving = getSnapPoints(bounds);
  const candidates: SnapCandidate[] = [];
  for (const target of targets) {
    const points = getSnapPoints(target.bounds);
    for (const axis of ['x', 'y'] as const) {
      for (const movingKey of getMovingSnapKeys(axis, constraints)) {
        for (const targetKey of axis === 'x' ? X_TARGET_KEYS : Y_TARGET_KEYS) {
          const offset = points[targetKey] - moving[movingKey];
          if (Math.abs(offset) <= threshold)
            candidates.push({
              axis,
              value: points[targetKey],
              offset,
              delta: Math.abs(offset),
              sourceId: target.id,
              movingKey,
              targetKey,
              targetKind: target.kind,
            });
        }
      }
    }
  }
  const neighborsOf: SpacingNeighborsOf = (box) =>
    findSpacingNeighbors(box, targets);
  candidates.push(
    ...equalSpacingCandidates(bounds, threshold, constraints, neighborsOf),
  );
  return resolveCandidateSet(bounds, candidates, constraints, neighborsOf);
}
