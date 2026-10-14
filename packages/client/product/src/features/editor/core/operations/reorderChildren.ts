import type {
  ReorderChildrenInput,
  OperationResult,
} from '@repo/workspace/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';

/**
 * Internal logic for reorderChildren — pure work, no atomic boundary.
 * Use `reorderChildren` (without underscore) from external callers.
 */
async function _reorderChildren(
  input: ReorderChildrenInput,
): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    // Root reordering (`parentId === null`) is not yet supported here. The
    // engine's `SceneGraph.reorderChildren(parentId: string, …)` requires a
    // non-null parent and validates each child's `sys:parentId === parentId`,
    // so passing null would never match a root node. Root reordering IS
    // achievable via a `moveNode(id, null, i)` fallback that re-computes each
    // node's sys:index (see `NodeDragInteraction` for that path) — this op
    // just doesn't wire it up yet, so reject upfront rather than silently
    // no-op. (`getChildIds` below DOES accept null, so the permutation check
    // would still work for the validation message.)
    if (input.parentId === null) {
      return {
        ok: false,
        error: {
          code: 'reorder-failed',
          message: 'Root reordering is not supported',
        },
      };
    }
    // Validate `orderedChildIds` is a permutation of the parent's current
    // children — same set, same length. The engine primitive skips ids that
    // don't belong to the parent (so a foreign id silently drops out), which
    // would leave a partial / divergent order; pre-validating keeps "valid
    // permutation or no mutation". Surface ops return OperationResult rather
    // than throw, so this guard can't lean on the atomic's rollback.
    const current = graph.getChildIds(input.parentId);
    if (input.orderedChildIds.length !== current.length) {
      return {
        ok: false,
        error: {
          code: 'reorder-failed',
          message:
            'orderedChildIds is not a permutation of the current children',
        },
      };
    }
    const currentSet = new Set(current);
    for (const id of input.orderedChildIds) {
      if (!currentSet.has(id)) {
        return {
          ok: false,
          error: {
            code: 'reorder-failed',
            message:
              'orderedChildIds is not a permutation of the current children',
          },
        };
      }
    }
    graph.reorderChildren(input.parentId, input.orderedChildIds);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'reorder-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical reorderChildren — reorders a parent's children into the given
 * permutation. `orderedChildIds` must be a permutation of the parent's current
 * children (same set, same length); otherwise it fails without mutating.
 *
 * Root reordering (`parentId === null`) is rejected for now: the engine's
 * `reorderChildren` requires a non-null parent. It's not structurally
 * impossible — root order can be set via a `moveNode(id, null, i)` fallback
 * (see `NodeDragInteraction`) — this op just doesn't wire that path up yet.
 */
export async function reorderChildren(
  input: ReorderChildrenInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    'Reorder',
    () => _reorderChildren(input),
    context,
  );
}
