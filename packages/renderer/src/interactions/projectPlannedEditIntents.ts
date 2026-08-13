import type { NodeComponents } from '@repo/engine/nodes';
import type { PlannedEditIntent } from '@repo/engine/operations';

/** Project canonical Engine plans onto renderer-local component overlays. */
export function projectPlannedEditIntents(
  plans: readonly PlannedEditIntent[],
): ReadonlyMap<string, Partial<NodeComponents>> {
  const patches = new Map<string, Partial<NodeComponents>>();
  for (const plan of plans) {
    if (plan.write.kind === 'instance-source-switch') {
      patches.set(plan.write.rootInstanceId, {
        ...patches.get(plan.write.rootInstanceId),
        ...(plan.write.rootComponentSetId === undefined &&
        plan.write.rootVariantId === undefined
          ? {}
          : {
              instance: plan.effectiveNode.components.instance,
              transform: plan.effectiveNode.components.transform,
            }),
        instanceOverrides: { properties: plan.write.overrides },
      });
      continue;
    }
    if (plan.write.kind === 'instance-property-override') {
      patches.set(plan.write.instanceId, {
        ...patches.get(plan.write.instanceId),
        instanceOverrides: { properties: plan.write.properties },
      });
      continue;
    }
    if (plan.write.kind === 'node-binding') {
      patches.set(plan.write.nodeId, {
        ...patches.get(plan.write.nodeId),
        valueSources: { sources: plan.write.sources },
      });
      continue;
    }
    const property = plan.property;
    if (property.kind === 'node-field' || property.kind === 'text-field') {
      continue;
    }
    const component = property.component;
    const value = plan.effectiveNode.components[component];
    if (value === undefined) continue;
    patches.set(plan.write.nodeId, {
      ...patches.get(plan.write.nodeId),
      [component]: value,
    });
  }
  return patches;
}
