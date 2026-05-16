import type { OperationResult, AutoLayoutInput } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { addAutoLayoutToFrame } from '@/features/editor/core/operations/addAutoLayoutToFrame';
import { removeAutoLayoutFromFrame } from '@/features/editor/core/operations/removeAutoLayoutFromFrame';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';

export function createAutoLayoutOps() {
  return {
    async addAutoLayoutToFrame(input: AutoLayoutInput): Promise<OperationResult> {
      return addAutoLayoutToFrame(input);
    },

    async removeAutoLayoutFromFrame(input: { frameId: NodeId }): Promise<OperationResult> {
      return removeAutoLayoutFromFrame(input);
    },

    /**
     * Toggles auto-layout on the given frame. Unlike the keyboard shortcut
     * (toggleAutoLayoutOnSelection), this takes an explicit frameId so it
     * can be called from agent mode without touching the selection store.
     */
    async toggleAutoLayout(input: { frameId: NodeId }): Promise<OperationResult> {
      return toggleAutoLayout(input);
    },
  };
}
