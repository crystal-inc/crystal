import type { Bounds, Point } from '../geometry/types';
import { getSnapPoints } from './getSnapPoints';
import type { SnapDecision, SnapLine, SnapTarget } from './types';

/** Numerical equality only; this is not the magnetic acquisition distance. */
export const SNAP_RELATION_EPSILON = 1e-6;

/** Build truthful contacts from final geometry, with no target selection here. */
export function collectSnapRelations(
  bounds: Bounds,
  targets: readonly SnapTarget[] | ReadonlyMap<string, SnapTarget>,
  decision: SnapDecision,
): SnapLine[] {
  const byId: ReadonlyMap<string, SnapTarget> = Array.isArray(targets)
    ? new Map(targets.map((target) => [target.id, target]))
    : (targets as ReadonlyMap<string, SnapTarget>);
  const moving = getSnapPoints(bounds);
  const lines = new Map<string, SnapLine>();
  for (const match of decision.matches) {
    const target = byId.get(match.sourceId);
    if (!target) continue;
    const points = getSnapPoints(target.bounds);
    const value = points[match.targetKey];
    if (Math.abs(moving[match.movingKey] - value) > SNAP_RELATION_EPSILON)
      continue;
    const key = `${match.axis}:${value}:${target.id}`;
    if (lines.has(key)) continue;
    const vertical = match.axis === 'x';
    const low = vertical ? target.bounds.y : target.bounds.x;
    const high = low + (vertical ? target.bounds.height : target.bounds.width);
    const from = Math.min(low, vertical ? bounds.y : bounds.x);
    const to = Math.max(
      high,
      vertical ? bounds.y + bounds.height : bounds.x + bounds.width,
    );
    const contact = (other: number): Point =>
      vertical ? { x: value, y: other } : { x: other, y: value };
    const contacts = match.targetKey.startsWith('center')
      ? [contact((low + high) / 2)]
      : low === high
        ? [contact(low)]
        : [contact(low), contact(high)];
    lines.set(key, {
      axis: match.axis,
      value,
      sourceId: target.id,
      from,
      to,
      contacts,
    });
  }
  return [...lines.values()].sort(
    (a, b) =>
      a.axis.localeCompare(b.axis) ||
      a.value - b.value ||
      a.sourceId.localeCompare(b.sourceId),
  );
}
