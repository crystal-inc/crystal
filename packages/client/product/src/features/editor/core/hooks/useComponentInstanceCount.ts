import { useCallback, useSyncExternalStore } from 'react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { componentInstanceCount } from '../operations/component-nodes/removeComponent';
import { useSceneGraph } from './useSelectedScene';

/**
 * How many instances draw the component `nodeId` belongs to, on any page, kept
 * current while mounted. `null` stands for a layer that is no component: it has
 * none, and the changes of the file are not followed for it.
 */
export function useComponentInstanceCount(nodeId: string | null): number {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const follows = nodeId !== null;
  return useSyncExternalStore(
    useCallback(
      (changed: () => void) =>
        follows
          ? doc.componentRegistry.subscribeComponentIndex(changed)
          : () => {},
      [doc, follows],
    ),
    () =>
      nodeId !== null && graph
        ? (componentInstanceCount(doc, graph, nodeId) ?? 0)
        : 0,
  );
}
