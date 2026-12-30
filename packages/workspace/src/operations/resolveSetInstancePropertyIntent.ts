import {
  componentFieldTarget,
  hasComponent,
  type ComponentPropertyDef,
} from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  createSwitchVariantIntent,
  type EditIntent,
} from '@repo/engine/operations';
import {
  resolveVariantForValue,
  variantValuesFor,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SetInstancePropertyInput } from './types';
import type { ComponentRegistry } from '../indexes/ComponentRegistry';

function acceptsValue(
  definition: ComponentPropertyDef,
  value: string | boolean,
): boolean {
  return definition.type === 'boolean'
    ? typeof value === 'boolean'
    : typeof value === 'string';
}

/**
 * Resolve the legacy surface's axis-or-property input onto the same semantic
 * intents used by the editor. Runtime domain behavior stays out of Product and
 * no second write model is kept for plugin/AI callers.
 */
export function resolveSetInstancePropertyIntent(
  graph: Pick<SceneGraphLike, 'getNode'>,
  components: Pick<
    ComponentRegistry,
    'resolveComponentSet' | 'getVariant' | 'getVariants'
  >,
  pageId: string,
  input: SetInstancePropertyInput,
): EditIntent {
  const instance = graph.getNode(input.instanceId);
  if (!instance || !hasComponent(instance, 'instance')) {
    throw new Error('node is not an instance');
  }
  const componentSetId = instance.components.instance.componentSetId;
  const source = components.resolveComponentSet({
    pageId,
    nodeId: componentSetId,
  });
  const set = source?.node;
  if (!source || !set || !hasComponent(set, 'componentSet')) {
    throw new Error('instance component set not found');
  }
  const sourcePageId = source.address.pageId;
  const target = { kind: 'node', nodeId: instance.id } as const;
  const axis = set.components.componentSet.variantAxes.find(
    ({ id }) => id === input.defId,
  );
  if (axis !== undefined) {
    if (typeof input.value !== 'string') {
      throw new Error('variant axis value must be a string');
    }
    const active = components.getVariant({
      pageId: sourcePageId,
      componentSetId: source.address.nodeId,
      variantId: instance.components.instance.variantId,
    });
    const axes = set.components.componentSet.variantAxes;
    const variantId = resolveVariantForValue(
      axes,
      active ? variantValuesFor(active, axes) : {},
      { axisId: axis.id, value: input.value },
      components.getVariants(source.address),
      set.components.componentSet.defaultVariantId,
    );
    return createSwitchVariantIntent(target, variantId);
  }

  const definition = set.components.componentPropertyDefs?.definitions.find(
    ({ id }) => id === input.defId,
  );
  if (definition === undefined || !acceptsValue(definition, input.value)) {
    throw new Error(
      'component property definition not found or value is invalid',
    );
  }
  return createSetPropertyIntent(
    target,
    componentFieldTarget('componentProperties', ['values', definition.id]),
    input.value,
  );
}
