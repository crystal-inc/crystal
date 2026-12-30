import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import {
  setComponentPropertyRef as setComponentPropertyRefInDocument,
  type OperationResult,
  type SetComponentPropertyRefInput,
} from '@repo/workspace/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';

/**
 * Binds (or unbinds) a child node's visibility / text / nested-instance target
 * to a component-property def id. Unbind (`defId: null`) preserves any OTHER
 * ref field on the node.
 */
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
  const page = findScenePage(doc, context?.graph ?? requireGraph());
  if (!page)
    return {
      ok: false,
      error: { code: 'node-not-found', message: 'node not found' },
    };
  try {
    const outcome = await executeOperationAction(
      doc,
      'Apply component property',
      (mutation) =>
        setComponentPropertyRefInDocument(
          doc,
          mutation,
          { ...input, pageId: page.id },
          TOKEN_GEOMETRY_PROPAGATION,
        ),
      context,
    );
    if (outcome === 'applied') return { ok: true };
    return {
      ok: false,
      error: {
        code: outcome,
        message:
          outcome === 'component-cycle'
            ? 'a component cannot contain itself'
            : 'node not found',
      },
    };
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
