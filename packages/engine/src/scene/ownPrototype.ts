/**
 * Where a node keeps its OWN prototype. Every node but an instance keeps it in
 * its `prototype` component. An INSTANCE keeps it in its overrides, addressed
 * to its root, as it keeps every other property edited on it; a component's
 * prototype is not inherited by its instances. The player, the editor and the
 * `.crystal` format all read and write it through here.
 */
import type {
  PrototypeComponent,
  PrototypeFlowStart,
  PrototypeInteraction,
} from '../nodes/prototype';
import type { NodeComponents } from '../nodes/types';
import type { InstancePropertyOverride } from './componentIdentity';

const FIELDS = ['interactions', 'flowStart'] as const;

/** Whether `override` holds a part of its instance's own prototype. */
export function isOwnPrototypeOverride({
  layerPath,
  property,
}: InstancePropertyOverride): boolean {
  return (
    layerPath.length === 0 &&
    property.kind === 'component-field' &&
    property.component === 'prototype'
  );
}

/** The node's own prototype; `undefined` when it has none or an empty one. */
export function ownPrototype(
  components: NodeComponents,
): PrototypeComponent | undefined {
  const overrides = components.instanceOverrides?.properties;
  if (components.instance === undefined || !overrides?.length)
    return components.prototype;
  let interactions = components.prototype?.interactions ?? [];
  let flowStart = components.prototype?.flowStart;
  for (const override of overrides) {
    if (!isOwnPrototypeOverride(override)) continue;
    const { property, value } = override;
    const stored = value.kind === 'value' ? value.value : undefined;
    if (property.kind !== 'component-field') continue;
    if ((property.path as readonly string[])[0] === 'interactions')
      interactions =
        (stored as unknown as readonly PrototypeInteraction[] | undefined) ??
        [];
    else flowStart = stored as unknown as PrototypeFlowStart | undefined;
  }
  if (flowStart !== undefined) return { interactions, flowStart };
  return interactions.length > 0 ? { interactions } : undefined;
}

/** `overrides` holding `prototype` as the instance's own, or none of it. */
export function withOwnPrototype(
  overrides: readonly InstancePropertyOverride[],
  prototype: PrototypeComponent | undefined,
): readonly InstancePropertyOverride[] {
  const others = overrides.filter(
    (override) => !isOwnPrototypeOverride(override),
  );
  if (prototype === undefined) return others;
  const own = FIELDS.flatMap((field) => {
    const value = prototype[field];
    if (value === undefined || (Array.isArray(value) && value.length === 0))
      return [];
    return {
      layerPath: [],
      property: {
        kind: 'component-field',
        component: 'prototype',
        path: [field],
      },
      value: { kind: 'value', value },
    } as unknown as InstancePropertyOverride;
  });
  return [...others, ...own];
}
