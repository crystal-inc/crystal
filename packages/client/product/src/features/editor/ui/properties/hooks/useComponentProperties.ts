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
  addComponentProperty as addComponentPropertyRaw,
  editComponentProperty as editComponentPropertyRaw,
  deleteComponentProperty as deleteComponentPropertyRaw,
} from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';
import {
  addVariantProperty as addVariantPropertyRaw,
  removeVariantProperty as removeVariantPropertyRaw,
  renameVariantProperty as renameVariantPropertyRaw,
} from '@/features/editor/core/operations/component-nodes/variantProperties';
import type { VariantAxisId } from '@repo/engine/scene';

interface ComponentSetOption {
  readonly id: string;
  readonly name: string;
}

/**
 * Every OTHER component of the file, on whichever page it lives: the pool of
 * instanceSwap targets (a set can't swap to itself). Those of the set's own
 * page come first. Current while mounted: one added, renamed or removed
 * elsewhere shows at once.
 */
function useSwapTargets(setId: string): readonly ComponentSetOption[] {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const read = (): readonly ComponentSetOption[] => {
    if (pageId === undefined) return [];
    const sets = doc.componentRegistry.getAllComponentSets();
    const here = sets.filter(({ address }) => address.pageId === pageId);
    // By id, as the property stores it: where pages repeat one, the set's own
    // page is the one it resolves to.
    const names = new Map<string, string>();
    for (const { address, node } of [...here, ...sets])
      if (address.nodeId !== setId && !names.has(address.nodeId))
        names.set(address.nodeId, node.name);
    return [...names].map(([id, name]) => ({ id, name }));
  };
  // As text, so that a change inside a component redraws nothing here.
  const listed = useSyncExternalStore(
    useCallback(
      (changed: () => void) =>
        doc.componentRegistry.subscribeComponentIndex(changed),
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
