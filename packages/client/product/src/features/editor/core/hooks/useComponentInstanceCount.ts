import { useCallback, useSyncExternalStore } from 'react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { componentInstanceCount } from '../operations/component-nodes/removeComponent';
import { useSceneGraph } from './useSelectedScene';

/**
 * How many instances draw the component `nodeId` belongs to, on any page, kept
 * current while mounted: 0 when the layer is no component.
 */
export function useComponentInstanceCount(nodeId: string): number {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  return useSyncExternalStore(
    useCallback(
      (changed: () => void) =>
        doc.componentRegistry.subscribeComponentIndex(changed),
      [doc],
    ),
    () => (graph ? (componentInstanceCount(doc, graph, nodeId) ?? 0) : 0),
  );
}
