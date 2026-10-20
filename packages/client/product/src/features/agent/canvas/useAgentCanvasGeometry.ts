import { useMemo, useSyncExternalStore } from 'react';
import { useCanvasGeometrySource } from '@/features/editor/core/hooks/useCanvasGeometrySource';
import { useCanvasVisibleRect } from '@/features/editor/core/hooks/useCanvasVisibleRect';
import { useViewport } from '@/features/editor/core/hooks/useViewport';
import { createAgentCanvasGeometryRuntime, type AgentRemovedGeometry } from './agentCanvasGeometryRuntime';
import { projectAgentCanvasWorldGeometry, type AgentCanvasGeometry } from './agentCanvasGeometry';

const EMPTY_REMOVED_GEOMETRY: AgentRemovedGeometry = [];

/** Pure camera projection of the target runtime's immutable world snapshot. */
export function useAgentCanvasGeometry(
  nodeIds: readonly string[],
  options?: { readonly retainMissing?: boolean; readonly removedGeometry?: AgentRemovedGeometry },
): readonly AgentCanvasGeometry[] {
  const source = useCanvasGeometrySource();
  const { x, y, scale } = useViewport();
  const visibleRect = useCanvasVisibleRect();
  const idsKey = JSON.stringify(nodeIds);
  const removedKey = JSON.stringify(options?.removedGeometry ?? EMPTY_REMOVED_GEOMETRY);
  const retainMissing = options?.retainMissing ?? false;
  const runtime = useMemo(() => createAgentCanvasGeometryRuntime({
    source, nodeIds, retainMissing, removedGeometry: options?.removedGeometry,
    // Serialized values preserve target identity across inline caller arrays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [source, idsKey, removedKey, retainMissing]);
  const world = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot, runtime.getSnapshot);
  return useMemo(() => world.flatMap((geometry) => {
    const projected = projectAgentCanvasWorldGeometry(geometry, { x, y, scale }, visibleRect);
    return projected ? [projected] : [];
  }), [world, x, y, scale, visibleRect]);
}
