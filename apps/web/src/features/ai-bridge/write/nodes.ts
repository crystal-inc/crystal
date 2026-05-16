import type { OperationResult, InsertNodeInput, MoveNodeInput, WrapInFrameInput, NodeId } from '@repo/ai/bridge';
import { createNode } from '@repo/engine/nodes';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { moveNodePreservingWorldPosition } from '@/features/editor/core/operations/moveNode';
import { wrapInFrame as opWrapInFrame } from '@/features/editor/core/operations/wrapInFrame';
import { trySetEscapeLock, trySetEnterLock, clearFrameLockForNode } from '@/features/editor/core/operations/locks';

function ok<T>(data?: T): OperationResult<T> {
  return { ok: true, data };
}

function fail<T = never>(code: string, message: string): OperationResult<T> {
  return { ok: false, error: { code, message } };
}

export function createNodeOps() {
  return {
    async insertNode(input: InsertNodeInput): Promise<OperationResult<{ nodeId: NodeId }>> {
      try {
        const scene = useSceneStore.getState();
        const node = createNode(
          input.node.type,
          {
            x: input.node.components?.transform?.x,
            y: input.node.components?.transform?.y,
            width: input.node.components?.transform?.width,
            height: input.node.components?.transform?.height,
          },
        );
        if (input.node.name) node.name = input.node.name;
        scene.addNode(node, input.parentId ?? undefined, input.index);
        return ok({ nodeId: node.id });
      } catch (e) {
        return fail('insert-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async moveNode(input: MoveNodeInput): Promise<OperationResult> {
      try {
        moveNodePreservingWorldPosition(input.nodeId, input.newParentId, input.index);
        return ok();
      } catch (e) {
        return fail('move-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async wrapInFrame(input: WrapInFrameInput): Promise<OperationResult<{ frameId: NodeId }>> {
      try {
        const frameId = opWrapInFrame([...input.nodeIds]);
        if (!frameId) return fail('wrap-failed', 'nodeIds is empty or wrap returned null');
        return ok({ frameId });
      } catch (e) {
        return fail('wrap-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async setEscapeLock(input: { nodeId: NodeId; parentId: NodeId }): Promise<OperationResult> {
      try {
        trySetEscapeLock(input.nodeId, input.parentId);
        return ok();
      } catch (e) {
        return fail('lock-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async setEnterLock(input: { nodeId: NodeId; parentId: NodeId }): Promise<OperationResult> {
      try {
        trySetEnterLock(input.nodeId, input.parentId);
        return ok();
      } catch (e) {
        return fail('lock-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async clearLocks(input: { nodeId: NodeId }): Promise<OperationResult> {
      try {
        clearFrameLockForNode(input.nodeId);
        return ok();
      } catch (e) {
        return fail('lock-failed', e instanceof Error ? e.message : String(e));
      }
    },
  };
}
