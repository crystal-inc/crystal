import type {
  WrapVariantInComponentSetInput,
  OperationResult,
} from '@repo/workspace/operations';
import { hasComponent, type NodeId } from '@repo/engine/nodes';
import { wrapInContainer } from '@repo/engine/operations';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import { applyComponentSetWrapFlags } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';

/**
 * Internal logic for wrapVariantInComponentSet — pure work, no atomic boundary.
 * Use `wrapVariantInComponentSet` (without underscore) from external callers.
 *
 * Wraps a single variant frame in a NEW componentSet container — the live
 * SceneGraph equivalent of the detached-BaseNode helper of the same name
 * (which the .fig importer uses pre-scene-construction). The scene mutation is
 * the same one `createComponent` performs once it has a frame: wrap the frame
 * in an outer frame via the engine's `wrapInContainer`, then stamp the
 * componentSet/component flags via `applyComponentSetWrapFlags` so the wrapper
 * becomes a ComponentSet and the inner frame becomes its default variant.
 */
async function _wrapVariantInComponentSet(
  input: WrapVariantInComponentSetInput,
): Promise<OperationResult<{ setId: NodeId }>> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();

    const variant = graph.getNode(input.variantId);
    if (!variant) {
      return {
        ok: false,
        error: {
          code: 'not-found',
          message: `Node ${input.variantId} not found`,
        },
      };
    }
    if (!hasComponent(variant, 'children')) {
      return {
        ok: false,
        error: { code: 'not-wrappable', message: 'variant must be a frame' },
      };
    }
    if (hasComponent(variant, 'componentSet')) {
      return {
        ok: false,
        error: {
          code: 'already-set',
          message: 'node is already a componentSet',
        },
      };
    }

    const setId = wrapInContainer(graph, [input.variantId], 'frame');
    if (setId === null) {
      return {
        ok: false,
        error: {
          code: 'wrap-failed',
          message: 'wrapInContainer rejected the variant',
        },
      };
    }
    applyComponentSetWrapFlags(scene, setId, input.variantId);

    return { ok: true, data: { setId: setId as NodeId } };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'wrap-variant-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical wrapVariantInComponentSet — wraps a variant frame in a new
 * ComponentSet container in a single labeled atomic undo entry.
 */
export async function wrapVariantInComponentSet(
  input: WrapVariantInComponentSetInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult<{ setId: NodeId }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    'Wrap in component set',
    () => _wrapVariantInComponentSet(input),
    context,
  );
}
