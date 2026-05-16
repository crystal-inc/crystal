import type { OperationResult, AutoLayoutInput, NodeId } from '@repo/ai/bridge';
import type { LayoutConfig } from '@repo/engine/layout';
import { addAutoLayoutToFrame as opAddAutoLayout } from '@/features/editor/core/operations/addAutoLayoutToFrame';
import { removeAutoLayoutFromFrame as opRemoveAutoLayout } from '@/features/editor/core/operations/removeAutoLayoutFromFrame';
import { addAutoLayoutToFrame } from '@/features/editor/core/operations/addAutoLayoutToFrame';
import { removeAutoLayoutFromFrame } from '@/features/editor/core/operations/removeAutoLayoutFromFrame';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { hasComponent } from '@repo/engine/nodes';

function ok(): OperationResult {
  return { ok: true };
}

function fail(code: string, message: string): OperationResult {
  return { ok: false, error: { code, message } };
}

export function createAutoLayoutOps() {
  return {
    async addAutoLayoutToFrame(input: AutoLayoutInput): Promise<OperationResult> {
      try {
        opAddAutoLayout(input.frameId, input.config as Partial<LayoutConfig> | undefined);
        return ok();
      } catch (e) {
        return fail('auto-layout-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async removeAutoLayoutFromFrame(input: { frameId: NodeId }): Promise<OperationResult> {
      try {
        opRemoveAutoLayout(input.frameId);
        return ok();
      } catch (e) {
        return fail('auto-layout-failed', e instanceof Error ? e.message : String(e));
      }
    },

    /**
     * Toggles auto-layout on the given frame. Unlike the keyboard shortcut
     * (toggleAutoLayoutOnSelection), this takes an explicit frameId so it
     * can be called from agent mode without touching the selection store.
     */
    async toggleAutoLayout(input: { frameId: NodeId }): Promise<OperationResult> {
      try {
        const graph = requireGraph();
        const node = graph.getNode(input.frameId);
        if (!node) return fail('auto-layout-failed', `Node ${input.frameId} not found`);
        if (!hasComponent(node, 'children')) {
          return fail('auto-layout-failed', `Node ${input.frameId} is not a frame`);
        }
        if (node.components.children.layout) {
          removeAutoLayoutFromFrame(input.frameId);
        } else {
          addAutoLayoutToFrame(input.frameId);
        }
        return ok();
      } catch (e) {
        return fail('auto-layout-failed', e instanceof Error ? e.message : String(e));
      }
    },
  };
}
