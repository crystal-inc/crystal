import type { SceneGraph } from '@repo/engine/scene';
import {
  hasComponent,
  type BaseNode,
  type ComponentPropertyDef,
} from '@repo/engine/nodes';
import type { FlatComponentProps, FlatPropValue } from './encodeSections';
import type { DeltaWireRegistry } from './deltaWireRegistry';
import { variantRef } from './nodeWireIdentity';

export function instanceComponentPropsSection(
  instance: BaseNode,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
): FlatComponentProps | undefined {
  const refs = instance.components.componentPropertyRefs;
  const values = flattenInstanceComponentProps(
    instance,
    instance.components.componentProperties?.values ?? {},
    graph,
    registry,
  );
  const hasRefs =
    refs !== undefined &&
    (refs.visible !== undefined ||
      refs.characters !== undefined ||
      refs.mainComponent !== undefined);
  if (values.length === 0 && !hasRefs) return undefined;
  return {
    role: 'instance',
    visible:
      refs?.visible === undefined
        ? 0
        : registry.componentPropDefIdFor(refs.visible),
    characters:
      refs?.characters === undefined
        ? 0
        : registry.componentPropDefIdFor(refs.characters),
    mainComponent:
      refs?.mainComponent === undefined
        ? 0
        : registry.componentPropDefIdFor(refs.mainComponent),
    values,
  };
}

export function flattenInstanceComponentProps(
  instance: BaseNode,
  values: Record<string, string | boolean>,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
): { defId: number; value: FlatPropValue }[] {
  const defs = instanceDefs(instance, graph);
  const defTypes = new Map(defs.map((def) => [def.id, def.type]));
  const effectiveValues: Record<string, string | boolean> = {};
  for (const def of defs) effectiveValues[def.id] = def.defaultValue;
  Object.assign(effectiveValues, values);
  const out: { defId: number; value: FlatPropValue }[] = [];
  for (const [defId, value] of Object.entries(effectiveValues)) {
    let flat: FlatPropValue;
    if (typeof value === 'boolean') {
      flat = { kind: 'bool', value };
    } else if (defTypes.get(defId) === 'instanceSwap') {
      flat = {
        kind: 'ref',
        target: swapTargetVariantRef(value, graph, registry),
      };
    } else {
      flat = { kind: 'text', text: value };
    }
    out.push({ defId: registry.componentPropDefIdFor(defId), value: flat });
  }
  return out;
}

function instanceDefs(
  instance: BaseNode,
  graph: SceneGraph,
): ComponentPropertyDef[] {
  const setId = instance.components.instance?.componentSetId;
  const set = setId === undefined ? undefined : graph.getNode(setId);
  return set !== undefined && hasComponent(set, 'componentPropertyDefs')
    ? set.components.componentPropertyDefs.definitions
    : [];
}

function swapTargetVariantRef(
  targetSetId: string,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
): number {
  const set = graph.getNode(targetSetId);
  return set !== undefined && hasComponent(set, 'componentSet')
    ? variantRef(graph, registry, set.components.componentSet.defaultVariantId)
    : 0;
}
