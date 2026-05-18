import type { OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { addAutoLayoutToFrame } from '@/features/editor/core/operations/addAutoLayoutToFrame';
import { removeAutoLayoutFromFrame } from '@/features/editor/core/operations/removeAutoLayoutFromFrame';

/**
 * Canonical toggleAutoLayout — explicit typed input, OperationResult envelope.
 * Reads no app selection state. Checks whether the frame currently has a
 * LayoutConfig and flips the state. Delegates to the canonical add/remove ops.
 *
 * For the keyboard-shortcut flow that reads from the selection store and
 * supports wrap-in-frame for primitive / multi-selection, use the interactive
 * wrapper `interactive/toggleAutoLayoutFromSelection`.
 */
export async function toggleAutoLayout(input: { frameId: NodeId }): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    const node = graph.getNode(input.frameId);
    if (!node) {
      return { ok: false, error: { code: 'no-node', message: `Node ${input.frameId} not found` } };
    }
    if (!hasComponent(node, 'children')) {
      return { ok: false, error: { code: 'auto-layout-failed', message: `Node ${input.frameId} is not a frame` } };
    }
    if (node.components.children.layout) {
      return removeAutoLayoutFromFrame(input);
    }
    return addAutoLayoutToFrame({ frameId: input.frameId });
  } catch (e) {
    return {
      ok: false,
      error: { code: 'auto-layout-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}
