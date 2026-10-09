import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useSceneNode } from '@/features/editor/core/hooks/useCanvasSceneNodes';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { hasComponent } from '@repo/engine/nodes';
import {
  addComponentProperty as addComponentPropertyRaw,
  editComponentProperty as editComponentPropertyRaw,
  deleteComponentProperty as deleteComponentPropertyRaw,
} from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';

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
  if (!graph || !node || !hasComponent(node, 'componentSet')) return null;

  const defs = hasComponent(node, 'componentPropertyDefs')
    ? node.components.componentPropertyDefs.definitions
    : [];
  const properties = defs;

  // Every OTHER componentSet in the document — the pool of instanceSwap targets
  // (a set can't swap to itself, so the authoring set is excluded).
  const componentSets: { id: string; name: string }[] = [];
  for (const n of graph.getAllNodes().values()) {
    if (hasComponent(n, 'componentSet') && n.id !== setId) {
      componentSets.push({ id: n.id, name: n.name });
    }
  }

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
