import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type {
  OperationResult,
  SetComponentPropertyRefInput,
} from '@repo/workspace/operations';
import type { ComponentPropertyRefsComponent } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

const REF_FIELDS = ['visible', 'characters', 'mainComponent'] as const;

/**
 * Internal logic for setComponentPropertyRef — pure work, no atomic boundary.
 * Use `setComponentPropertyRef` (without underscore) from external callers.
 *
 * Binds (or unbinds) a child node's visibility / text / nested-instance target
 * to a component-property def id. Unbind (`defId: null`) preserves any OTHER ref
 * field on the node — the carrier has no single-scalar delete, so it clears the
 * whole ref component and rewrites the remaining fields.
 */
async function _setComponentPropertyRef(
  input: SetComponentPropertyRefInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  try {
    const scene = context?.graph ?? useSceneStore.getState();
    const graph = context?.graph ?? requireGraph();
    const node = graph.getNode(input.nodeId);
    if (!node) {
      return {
        ok: false,
        error: { code: 'node-not-found', message: 'node not found' },
      };
    }

    if (input.defId !== null) {
      scene.updateComponent(input.nodeId, 'componentPropertyRefs', {
        [input.field]: input.defId,
      });
      return { ok: true };
    }

    // Unbind — clear this field, keep the others.
    if (!hasComponent(node, 'componentPropertyRefs')) return { ok: true };
    const refs = node.components.componentPropertyRefs;
    const kept: ComponentPropertyRefsComponent = {};
    for (const field of REF_FIELDS) {
      const v = refs[field];
      if (v !== undefined && field !== input.field) kept[field] = v;
    }
    scene.removeComponent(input.nodeId, 'componentPropertyRefs');
    if (Object.keys(kept).length > 0) {
      scene.updateComponent(input.nodeId, 'componentPropertyRefs', kept);
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'set-component-property-ref-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

export async function setComponentPropertyRef(
  input: SetComponentPropertyRefInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  return runWorkspaceAction(
    doc,
    'Apply component property',
    () => _setComponentPropertyRef(input, context),
    context?.captureSelection,
  );
}
