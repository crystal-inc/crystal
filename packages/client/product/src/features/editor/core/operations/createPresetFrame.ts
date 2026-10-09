import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  CreatePresetFrameInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { createNode } from '@repo/engine/nodes';
import { assignNumberedNodeNames } from '@repo/engine/operations';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Internal logic for createPresetFrame — pure work, no atomic boundary.
 * Use `createPresetFrame` (without underscore) from external callers.
 */
async function _createPresetFrame(
  input: CreatePresetFrameInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ frameId: NodeId }>> {
  try {
    const graph = context?.graph ?? requireGraph();
    const scene = context?.graph ?? useSceneStore.getState();
    const node = createNode('frame', {
      transform: {
        x: input.position.x,
        y: input.position.y,
        width: input.preset.width,
        height: input.preset.height,
        rotation: 0,
      },
    });
    node.name = input.preset.name;
    assignNumberedNodeNames(graph, [node], input.preset.name);
    scene.addNode(node);
    return { ok: true, data: { frameId: node.id as NodeId } };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'create-preset-frame-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical createPresetFrame — typed input, OperationResult envelope.
 * Creates a frame at the given world position with the preset's dimensions,
 * names it `<preset.name> <N>` where N is the one more than the highest suffix currently used for that
 * preset name in the scene, and adds it at the document root.
 *
 * Pure surface op — no Zustand selection / viewport reads. The UI wrapper
 * `createPresetFrameFromViewport` (interactive/) computes the viewport-
 * centered position and updates selection after.
 */
export async function createPresetFrame(
  input: CreatePresetFrameInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ frameId: NodeId }>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return runWorkspaceAction(
    doc,
    'Create frame',
    () => _createPresetFrame(input, context),
    context?.captureSelection,
  );
}
