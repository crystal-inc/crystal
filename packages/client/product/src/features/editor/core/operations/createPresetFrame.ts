import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  CreatePresetFrameInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { createNode } from '@repo/engine/nodes';
import { useSceneStore } from '@/features/editor/core/stores/scene';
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
    const scene = context?.graph ?? useSceneStore.getState();
    const existing = Array.from(scene.getAllNodes().values()).filter(
      (n) => n.type === 'frame',
    ).length;

    const node = createNode('frame', {
      transform: {
        x: input.position.x,
        y: input.position.y,
        width: input.preset.width,
        height: input.preset.height,
        rotation: 0,
      },
    });
    const named = { ...node, name: `${input.preset.name} ${existing + 1}` };

    scene.addNode(named);
    return { ok: true, data: { frameId: named.id as NodeId } };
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
 * names it `<preset.name> <N>` where N is the next free index across all
 * frames in the scene, and adds it at the document root.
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
