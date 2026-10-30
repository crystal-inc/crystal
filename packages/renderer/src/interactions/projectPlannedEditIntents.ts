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
        ...(plan.property.kind === 'collection-item-field' &&
        plan.property.component === 'fills' &&
        plan.property.range !== undefined
          ? { text: plan.effectiveNode.components.text }
          : {}),
      });
      continue;
    }
    const property = plan.property;
    if (
      (property.kind === 'text-field' && property.field === 'fills') ||
      (property.kind === 'collection-item-field' &&
        property.component === 'fills' &&
        property.range !== undefined)
    ) {
      patches.set(plan.write.nodeId, {
        ...patches.get(plan.write.nodeId),
        text: plan.effectiveNode.components.text,
        fills: plan.effectiveNode.components.fills,
        valueSources: plan.effectiveNode.components.valueSources,
      });
      continue;
    }
    if (property.kind === 'node-field' || property.kind === 'text-field') {
      continue;
    }
    const component = property.component;
    const value = plan.effectiveNode.components[component];
    if (value === undefined) continue;
    let projectedValue = value;
    if (
      property.kind === 'component-field' &&
      plan.write.kind === 'node-property' &&
      plan.write.value.kind === 'absent' &&
      property.path.length === 1
    ) {
      const [field] = property.path;
      projectedValue = { ...value, [field]: undefined } as typeof value;
    }
    patches.set(plan.write.nodeId, {
      ...patches.get(plan.write.nodeId),
      // A top-level optional field needs an explicit absence marker because
      // component patches merge shallowly. For nested fields, the complete
      // canonical parent object already replaces the previous parent and must
      // stay JSON-safe (without an own `undefined` leaf).
      [component]: projectedValue,
    });
  }
  return patches;
}
