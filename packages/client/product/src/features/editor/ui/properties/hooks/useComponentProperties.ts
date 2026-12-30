import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useSceneNode } from '@/features/editor/core/hooks/useCanvasSceneNodes';
import {
  useSceneGraph,
  useScenePageId,
} from '@/features/editor/core/hooks/useSelectedScene';
import { hasComponent } from '@repo/engine/nodes';
import { componentNodeAddressKey } from '@repo/engine/scene';
import { componentSetsThatWouldCycle } from '@repo/workspace/operations';
import {
  addComponentProperty as addComponentPropertyRaw,
  editComponentProperty as editComponentPropertyRaw,
  deleteComponentProperty as deleteComponentPropertyRaw,
} from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';

interface ComponentSetOption {
  readonly id: string;
  readonly name: string;
}

/**
 * Every component of the page a slot of the set can show: the pool of
 * instanceSwap targets, without the set and those that show it. Current while
 * mounted: one added, renamed or removed elsewhere shows at once.
 */
function useSwapTargets(setId: string): readonly ComponentSetOption[] {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const pageId = useScenePageId();
  const read = (): readonly ComponentSetOption[] => {
    if (!graph || pageId === undefined) return [];
    const refused = componentSetsThatWouldCycle(doc.componentRegistry, [
      { pageId, nodeId: setId },
    ]);
    return [...doc.componentRegistry.getComponentSetIds(pageId)].flatMap(
      (id) => {
        const node = refused.has(
          componentNodeAddressKey({ pageId, nodeId: id }),
        )
          ? undefined
          : graph.getNode(id);
        return node ? [{ id, name: node.name }] : [];
      },
    );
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
 * (BOOLEAN today; text/instanceSwap ride CP-D/E). Variant axes have their own
 * explicit component-set model and never appear in this definition list.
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
