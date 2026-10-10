import type { GeometryQuantityRef } from './dependencyGraph';
import type { SceneGeometryPlan } from './types';

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalGeometryValue(value: unknown): unknown {
  if (typeof value === 'number') return value === 0 ? 0 : value;
  if (Array.isArray(value)) return value.map(canonicalGeometryValue);
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort(compareCodeUnits)) {
      output[key] = canonicalGeometryValue(
        (value as Record<string, unknown>)[key],
      );
    }
    return output;
  }
  return value;
}

function geometryPlanFingerprint(
  plan: SceneGeometryPlan,
  compareIds: (left: string, right: string) => number,
): string {
  return JSON.stringify(
    [...plan]
      .sort(([left], [right]) => compareIds(left, right))
      .map(([id, patch]) => [id, canonicalGeometryValue(patch)]),
  );
}

/** Call-local history of immutable coordinator-owned plans, bounded by its
 * pass limit. A different number of entries cannot have the same serialized
 * plan. Closed canonical stages can therefore delay serialization until a
 * same-size predecessor exists; extension stages retain eager serialization. */
export function createGeometryPlanCycleDetector(
  compareIds: (left: string, right: string) => number,
  deferFingerprints: boolean,
): (plan: SceneGeometryPlan, pass: number) => number | undefined {
  if (!deferFingerprints) {
    const fingerprints = new Map<string, number>();
    return (plan, pass) => {
      const fingerprint = geometryPlanFingerprint(plan, compareIds);
      const previous = fingerprints.get(fingerprint);
      if (previous === undefined) fingerprints.set(fingerprint, pass);
      return previous;
    };
  }
  const bySize = new Map<
    number,
    {
      readonly plan: SceneGeometryPlan;
      readonly pass: number;
      fingerprint?: string;
    }[]
  >();
  return (plan, pass) => {
    const previousPlans = bySize.get(plan.size);
    if (previousPlans === undefined) {
      bySize.set(plan.size, [{ plan, pass }]);
      return undefined;
    }
    const fingerprint = geometryPlanFingerprint(plan, compareIds);
    for (const previous of previousPlans) {
      previous.fingerprint ??= geometryPlanFingerprint(
        previous.plan,
        compareIds,
      );
      if (previous.fingerprint === fingerprint) return previous.pass;
    }
    previousPlans.push({ plan, pass, fingerprint });
    return undefined;
  };
}

export function changedTransformCyclePath(
  before: SceneGeometryPlan,
  after: SceneGeometryPlan,
  compareIds: (left: string, right: string) => number,
): readonly GeometryQuantityRef[] {
  const changedIds = [...new Set([...before.keys(), ...after.keys()])]
    .filter(
      (nodeId) =>
        JSON.stringify(canonicalGeometryValue(before.get(nodeId))) !==
        JSON.stringify(canonicalGeometryValue(after.get(nodeId))),
    )
    .sort(compareIds);
  if (changedIds.length === 0) return [];
  const path = changedIds.map((nodeId) => ({
    nodeId,
    quantity: 'final-transform' as const,
  }));
  return [...path, { ...path[0]! }];
}
