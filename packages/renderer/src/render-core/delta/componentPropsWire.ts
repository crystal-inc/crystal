import {
  materializeInstancePropertyOverrides,
  type ResolvedComponentSet,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  hasComponent,
  type BaseNode,
  type ComponentPropertyDef,
} from '@repo/engine/nodes';
import type { FlatComponentProps, FlatPropValue } from './encodeSections';
import type { DeltaWireRegistry } from './deltaWireRegistry';
import { variantRef } from './nodeWireIdentity';
import type { ComponentWireResolution } from './componentWireResolution';

export function instanceComponentPropsSection(
  instance: BaseNode,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  resolution?: ComponentWireResolution,
): FlatComponentProps | undefined {
  if (resolution?.blockedInstanceIds?.has(instance.id)) return undefined;
  const refs = instance.components.componentPropertyRefs;
  // The panel stores a value set on an instance as a ROOT instance override
  // (what Reset instance clears); the engine resolves over it, so the values
  // sent here are the instance's own with those overrides applied.
  const values = flattenInstanceComponentProps(
    instance,
    rootInstancePropertyValues(instance),
    graph,
    registry,
    resolution,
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

function rootInstancePropertyValues(instance: BaseNode) {
  return (
    materializeInstancePropertyOverrides(
      instance,
      [],
      instance.components.instanceOverrides?.properties ?? [],
    ).components.componentProperties?.values ?? {}
  );
}

/** Targets stored in typed root properties, including defaults and inspector overrides. */
export function instanceSwapTargetIds(
  instance: BaseNode,
  set: BaseNode,
): string[] | undefined {
  const defs = set.components.componentPropertyDefs?.definitions;
  if (!defs?.some((def) => def.type === 'instanceSwap')) return;
  const values = rootInstancePropertyValues(instance);
  const targets: string[] = [];
  for (const def of defs) {
    if (def.type !== 'instanceSwap') continue;
    const target = values[def.id] ?? def.defaultValue;
    if (typeof target === 'string') targets.push(target);
  }
  return targets;
}

/** Use the same qualification and default variant for installation and encoding. */
export function resolveInstanceSwapSource(
  targetSetId: string,
  resolution: ComponentWireResolution,
): ResolvedComponentSet | undefined {
  const source = resolution.components.resolveComponentSet({
    pageId: resolution.pageId,
    nodeId: targetSetId,
  });
  const variant = source?.node.components.componentSet?.defaultVariantId;
  return variant !== undefined && source?.scene.getNode(variant)
    ? source
    : undefined;
}

export function flattenInstanceComponentProps(
  instance: BaseNode,
  values: Record<string, string | boolean>,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  resolution?: ComponentWireResolution,
): { defId: number; value: FlatPropValue }[] {
  const defs = instanceDefs(instance, graph, resolution);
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
        target: swapTargetVariantRef(value, graph, registry, resolution),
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
  resolution?: ComponentWireResolution,
): ComponentPropertyDef[] {
  const setId = instance.components.instance?.componentSetId;
  const resolved =
    setId === undefined || resolution === undefined
      ? undefined
      : resolution.components.resolveComponentSet({
          pageId: resolution.pageId,
          nodeId: setId,
        });
  const set =
    resolution === undefined
      ? setId === undefined
        ? undefined
        : graph.getNode(setId)
      : resolved?.node;
  return set !== undefined && hasComponent(set, 'componentPropertyDefs')
    ? set.components.componentPropertyDefs.definitions
    : [];
}

function swapTargetVariantRef(
  targetSetId: string,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  resolution?: ComponentWireResolution,
): number {
  const resolved =
    resolution && resolveInstanceSwapSource(targetSetId, resolution);
  const set =
    resolution === undefined ? graph.getNode(targetSetId) : resolved?.node;
  return set !== undefined && hasComponent(set, 'componentSet')
    ? variantRef(
        resolved?.scene ?? graph,
        registry,
        set.components.componentSet.defaultVariantId,
      )
    : 0;
}
