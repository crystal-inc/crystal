import type { BaseNode } from '../nodes/types';
import {
  componentNodeAddressKey,
  type ComponentNodeAddress,
} from './ComponentIndexReader';
import {
  ComponentSwapDependencies,
  componentOwnerLookup,
} from './ComponentSwapDependencies';

/** Follow authored and swapped sources as a clipboard forest or render selection grows.
 * Feed each reachable node once, including definitions discovered by visit. */
export function createSceneComponentCollector({
  readNode,
  resolveSet,
  visit,
  sourceNodeIds,
}: {
  readNode(pageId: string, id: string): BaseNode | undefined;
  resolveSet(address: ComponentNodeAddress): ComponentNodeAddress | undefined;
  visit(pageId: string, id: string): void;
  /** A copied node can already have a different id from its definition. */
  sourceNodeIds?: ReadonlyMap<string, string>;
}) {
  // A string is a node dependency only when a component swap consumes it.
  // The assignment can precede its declaration or the nested instance that
  // reads it. Connect the two as the transitive definition closure expands.
  const sourcePages = new Map<string, string>();
  const qualified = (pageId: string, nodeId: string) => {
    const key = componentNodeAddressKey({ pageId, nodeId });
    sourcePages.set(key, pageId);
    return key;
  };
  const sourceKey = (pageId: string, id: string) => {
    const nodeId = sourceNodeIds?.get(id) ?? id;
    const source = resolveSet({ pageId, nodeId });
    return source && qualified(source.pageId, source.nodeId);
  };
  // The nested layer resolves a swap on its definition's page even when the
  // outer instance authored that value elsewhere and IDs collide across pages.
  const swaps = new ComponentSwapDependencies((id, source) => {
    const pageId = sourcePages.get(source)!;
    visit(pageId, id);
    return sourceKey(pageId, id);
  });
  const ownersByPage = new Map<
    string,
    ReturnType<typeof componentOwnerLookup>
  >();
  const containingSet = (pageId: string, parentId: string | null) => {
    let lookup = ownersByPage.get(pageId);
    if (!lookup) {
      lookup = componentOwnerLookup((id) => {
        const node = readNode(pageId, id);
        return (
          node && { parent: node.parentId, set: !!node.components.componentSet }
        );
      });
      ownersByPage.set(pageId, lookup);
    }
    const id = lookup(parentId && (sourceNodeIds?.get(parentId) ?? parentId));
    return id && qualified(pageId, id);
  };
  return (node: BaseNode, contextPageId: string) => {
    const { components } = node;
    if (components.componentPropertyDefs) {
      const set = qualified(
        contextPageId,
        sourceNodeIds?.get(node.id) ?? node.id,
      );
      for (const def of components.componentPropertyDefs.definitions) {
        if (def.type === 'instanceSwap') swaps.declare(set, def.id);
        if (typeof def.defaultValue === 'string')
          swaps.assign(set, def.id, def.defaultValue);
      }
    }
    const instance = components.instance;
    if (!instance) return;
    visit(contextPageId, instance.componentSetId);
    const layer = components.componentLayer?.id;
    const ref = components.componentPropertyRefs?.mainComponent;
    const properties = Object.entries(
      components.componentProperties?.values ?? {},
    );
    const overrides = components.instanceOverrides?.properties ?? [];
    const hasInputs = properties.length > 0 || overrides.length > 0;
    if (!layer && !ref && !hasInputs) return;
    const owner = sourceKey(contextPageId, instance.componentSetId);
    const parent =
      layer || ref ? containingSet(contextPageId, node.parentId) : undefined;
    const readInputs = (source: string | undefined) => {
      const assign = (
        key: string,
        value: unknown,
        path?: readonly string[],
      ) => {
        if (typeof value !== 'string' || !source) return;
        if (path?.length)
          swaps.atLayer(source, path, (_parent, _layer, target) =>
            swaps.assign(target, key, value),
          );
        else swaps.assign(source, key, value);
      };
      for (const [id, value] of properties) assign(id, value);
      for (const { property, value, layerPath } of overrides) {
        if (value.kind !== 'value' || property.kind !== 'component-field')
          continue;
        const [field, id] = property.path;
        if (
          property.component === 'instance' &&
          field === 'componentSetId' &&
          typeof value.value === 'string'
        ) {
          visit(contextPageId, value.value);
          if (source && layerPath.length) {
            const targetId = value.value;
            swaps.atLayer(source, layerPath, (parent, layer) => {
              const pageId = sourcePages.get(parent)!;
              visit(pageId, targetId);
              const target = sourceKey(pageId, targetId);
              if (target) swaps.layerSource(parent, layer, target);
            });
          }
        } else if (
          property.component === 'componentProperties' &&
          field === 'values'
        ) {
          if (id !== undefined) assign(id, value.value, layerPath);
          else if (value.value && typeof value.value === 'object')
            for (const [key, v] of Object.entries(value.value))
              assign(key, v, layerPath);
        }
      }
    };
    swaps.instanceSources(
      owner,
      parent,
      layer,
      ref,
      hasInputs ? readInputs : undefined,
    );
  };
}
