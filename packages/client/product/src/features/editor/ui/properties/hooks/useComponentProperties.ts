import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useSceneNode } from '@/features/editor/core/hooks/useCanvasSceneNodes';
import {
  useSceneGraph,
  useScenePageId,
} from '@/features/editor/core/hooks/useSelectedScene';
import { hasComponent } from '@repo/engine/nodes';
import {
  componentNodeAddressKey,
  type VariantAxisId,
} from '@repo/engine/scene';
import { componentSetsThatWouldCycle } from '@repo/workspace/operations';
import {
  addComponentProperty as addComponentPropertyRaw,
  editComponentProperty as editComponentPropertyRaw,
  deleteComponentProperty as deleteComponentPropertyRaw,
} from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';
import {
  addVariantProperty as addVariantPropertyRaw,
  removeVariantProperty as removeVariantPropertyRaw,
  renameVariantProperty as renameVariantPropertyRaw,
} from '@/features/editor/core/operations/component-nodes/variantProperties';

interface ComponentSetOption {
  readonly id: string;
  readonly name: string;
}

/**
 * Every component of the file a slot of the set can show, on whichever page it
 * lives: the pool of instanceSwap targets, without the set and those that show
 * it. Those of the set's own page come first. Current while mounted: one added,
 * renamed or removed elsewhere shows at once.
 */
function useSwapTargets(setId: string): readonly ComponentSetOption[] {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const read = (): readonly ComponentSetOption[] => {
    if (pageId === undefined) return [];
    const refused = componentSetsThatWouldCycle(doc.componentRegistry, [
      { pageId, nodeId: setId },
    ]);
    const sets = doc.componentRegistry.getAllComponentSets();
    const here = sets.filter(({ address }) => address.pageId === pageId);
    // By id, as the property stores it: where pages repeat one, the set's own
    // page is the one it resolves to.
    const targets = new Map<string, (typeof sets)[number]>();
    for (const set of [...here, ...sets])
      if (!targets.has(set.address.nodeId))
        targets.set(set.address.nodeId, set);
    return [...targets.values()]
      .filter(({ address }) => !refused.has(componentNodeAddressKey(address)))
      .map(({ address, node }) => ({ id: address.nodeId, name: node.name }));
  };
  // As text, so that a change inside a component redraws nothing here.
  const listed = useSyncExternalStore(
    useCallback(
      (changed: () => void) =>
        doc.componentRegistry.subscribeComponentIndex((change) => {
          // It reports every changed layer, also those outside any component.
          const wholePage = change.nodeIds === undefined;
          if (wholePage || change.componentSetIds.size > 0) changed();
        }),
      [doc],
    ),
    () => JSON.stringify(read()),
  );
  return useMemo(
    () => JSON.parse(listed) as readonly ComponentSetOption[],
    [listed],
  );
}

/**
 * Reactive read + write surface for a component set's TYPED property defs
 * (boolean, text, instance swap), and the writes to its variant axes. Those are
 * read with the variants that hold their values, in `useComponentSection`.
 *
 * `useSceneNode(setId)` fires on the set's own changes (the defs blob lives on
 * the set), so the editor re-renders on add/edit/delete without extra wiring.
 */
export function useComponentProperties(setId: string) {
  const addComponentProperty = useWorkspaceOperation(addComponentPropertyRaw);
  const editComponentProperty = useWorkspaceOperation(editComponentPropertyRaw);
  const deleteComponentProperty = useWorkspaceOperation(
    deleteComponentPropertyRaw,
  );
  const addVariantProperty = useWorkspaceOperation(addVariantPropertyRaw);
  const renameVariantProperty = useWorkspaceOperation(renameVariantPropertyRaw);
  const removeVariantProperty = useWorkspaceOperation(removeVariantPropertyRaw);
  const graph = useSceneGraph();
  const node = useSceneNode(setId);
  const componentSets = useSwapTargets(setId);
  if (!graph || !node || !hasComponent(node, 'componentSet')) return null;

  const defs = hasComponent(node, 'componentPropertyDefs')
    ? node.components.componentPropertyDefs.definitions
    : [];
  const properties = defs;

  return {
    properties,
    componentSets,
    addVariantAxis: (name: string) => addVariantProperty({ setId, name }),
    renameVariantAxis: (axisId: VariantAxisId, name: string) =>
      renameVariantProperty({ setId, axisId, name }),
    removeVariantAxis: (axisId: VariantAxisId) =>
      removeVariantProperty({ setId, axisId }),
    addBoolean: (name: string, defaultValue: boolean) =>
      addComponentProperty({ setId, name, type: 'boolean', defaultValue }),
    addText: (name: string, defaultValue: string) =>
      addComponentProperty({ setId, name, type: 'text', defaultValue }),
    addInstanceSwap: (name: string, defaultSetId: string) =>
      addComponentProperty({
        setId,
        name,
        type: 'instanceSwap',
        defaultValue: defaultSetId,
        // The default target leads the picker (preferred-first).
        preferredValues: [defaultSetId],
      }),
    editProperty: (
      defId: string,
      patch: { name?: string; defaultValue?: string | boolean },
    ) => editComponentProperty({ setId, defId, patch }),
    removeProperty: (defId: string) =>
      deleteComponentProperty({ setId, defId }),
  };
}

export type ComponentProperties = NonNullable<
  ReturnType<typeof useComponentProperties>
>;
