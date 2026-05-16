import type { OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { requireGraph, useSceneStore } from '@/features/editor/core/stores/scene';

/**
 * Canonical removeAutoLayoutFromFrame — explicit typed input, OperationResult envelope.
 * Removes the LayoutConfig from a frame and strips per-child `layoutChild`
 * components from all its children. Used by both the property-panel "remove
 * auto layout" button and the Shift+A toggle when applied to an existing
 * auto-layout frame.
 */
export async function removeAutoLayoutFromFrame(input: { frameId: NodeId }): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    const scene = useSceneStore.getState();
    const node = graph.getNode(input.frameId);
    if (!node?.components.children) return { ok: true };

    for (const childId of graph.getChildIds(input.frameId)) {
      const child = graph.getNode(childId);
      if (child?.components.layoutChild) {
        scene.removeComponent(childId, 'layoutChild');
      }
    }
    scene.updateComponent(input.frameId, 'children', { layout: null });
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'auto-layout-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}
