import type { BaseNode } from '@repo/engine/nodes';
import {
  ComponentSwapDependencies,
  componentOwnerLookup,
  componentNodeAddressKey,
  visitSceneHierarchy,
  COMPONENT_SET_DEFAULT_VARIANT_ID,
} from '@repo/engine/scene';
import type { InternalClipboardItem } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';

/** Capture the transitive set of component definitions as one parent-first forest per page. */
export function collectClipboardDefinitions(
  doc: WorkspaceDoc,
  pageId: string,
  items: readonly InternalClipboardItem[],
  sourceNodeIds: ReadonlyMap<string, string>,
) {
  let members: { pageId: string; node: BaseNode }[] = [];
  const compact = doc.compactDocument;
  // Built at most once per copy, and only for a reference no copied set resolves.
  let nodePages: ReturnType<WorkspaceDoc['createNodePageLookup']> | undefined;
  // Yjs page graphs can contain the same node ID.
  const forests = new Map<string, { roots: Set<string>; seen: Set<string> }>();
  let joinedRoots = false;
  const pending: { node: BaseNode; pageId: string }[] = [];
  const freezeSet = (reference: {
    pageId: string;
    nodeId: string;
  }): boolean => {
    const set = doc.componentIndex.resolveComponentSet(reference);
    if (!set) return false;
    const { pageId } = set.address;
    let forest = forests.get(pageId);
    if (!forest) {
      forest = { roots: new Set(), seen: new Set() };
      forests.set(pageId, forest);
    }
    const { roots, seen } = forest;
    if (seen.has(set.node.id)) return true;
    roots.add(set.node.id);
    visitSceneHierarchy([set.node.id], (id) => {
      if (seen.has(id)) {
        // Previously requested on its own. Its real parent is now captured too.
        if (roots.delete(id)) joinedRoots = true;
        return;
      }
      const node = set.scene.getNode(id);
      if (!node) return;
      seen.add(id);
      const entry = { node, pageId };
      pending.push(entry);
      members.push(entry);
      return set.scene.getChildIds(id);
    });
    return true;
  };
  for (const item of items) {
    if (item.kind === 'variant')
      freezeSet({ pageId, nodeId: item.componentSetId });
    else for (const node of item.nodes) pending.push({ node, pageId });
  }
  // Nested swaps resolve on the page of the nested layer. Keep all indexed
  // matches on page-local (Yjs) IDs. Compact IDs are unique across a file:
  // only the owning cold page needs a graph to register its component set.
  const visitedIds = new Set<string>();
  const visit = (contextPageId: string, id: string): void => {
    if (visitedIds.has(id)) return;
    visitedIds.add(id);
    if (compact) {
      if (freezeSet({ pageId: contextPageId, nodeId: id })) return;
      if (sourceNodeIds.has(id)) return; // A copied master already travels in the forest.
    }
    for (const owner of (nodePages ??= doc.createNodePageLookup())(id)) {
      const isSet = compact
        ? compact.isLive('node', id) &&
          compact.get('node', id, COMPONENT_SET_DEFAULT_VARIANT_ID) !==
            undefined
        : doc.componentRegistry.getComponentSetIds(owner).has(id);
      if (!isSet) continue;
      // A cold compact page builds its graph so its set can be resolved.
      doc.getPage(owner)?.sceneGraph.getNode(id);
      freezeSet({ pageId: owner, nodeId: id });
    }
  };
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
    const nodeId = sourceNodeIds.get(id) ?? id;
    const source = doc.componentIndex.resolveComponentSet({ pageId, nodeId });
    return source && qualified(source.address.pageId, source.address.nodeId);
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
      const sourceGraph = doc.getPage(pageId)!.sceneGraph;
      lookup = componentOwnerLookup((id) => {
        const node = sourceGraph.getNode(id);
        return (
          node && { parent: node.parentId, set: !!node.components.componentSet }
        );
      });
      ownersByPage.set(pageId, lookup);
    }
    const id = lookup(parentId && (sourceNodeIds.get(parentId) ?? parentId));
    return id && qualified(pageId, id);
  };
  for (let index = 0; index < pending.length; index += 1) {
    const { node, pageId: contextPageId } = pending[index]!;
    const { components } = node;
    if (components.componentPropertyDefs) {
      const set = qualified(
        contextPageId,
        sourceNodeIds.get(node.id) ?? node.id,
      );
      for (const def of components.componentPropertyDefs.definitions) {
        if (def.type === 'instanceSwap') swaps.declare(set, def.id);
        if (typeof def.defaultValue === 'string')
          swaps.assign(set, def.id, def.defaultValue);
      }
    }
    const instance = components.instance;
    if (!instance) continue;
    visit(contextPageId, instance.componentSetId);
    const layer = components.componentLayer?.id;
    const ref = components.componentPropertyRefs?.mainComponent;
    const properties = Object.entries(
      components.componentProperties?.values ?? {},
    );
    const overrides = components.instanceOverrides?.properties ?? [];
    const hasInputs = properties.length > 0 || overrides.length > 0;
    if (!layer && !ref && !hasInputs) continue;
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
  }

  if (joinedRoots) {
    members = [];
    for (const [pageId, { roots }] of forests) {
      const scene = doc.getPage(pageId)!.sceneGraph;
      visitSceneHierarchy(roots, (id) => {
        const node = scene.getNode(id);
        if (!node) return;
        members.push({ pageId, node });
        return scene.getChildIds(id);
      });
    }
  }
  return { members, visitedIds };
}
