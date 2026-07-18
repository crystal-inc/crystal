import type { UpdateComponentInput, OperationResult } from '@repo/workspace/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Internal logic for updateComponent — pure work, no atomic boundary.
 * Use `updateComponent` (without underscore) from external callers.
 */
async function _updateComponent(input: UpdateComponentInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    // Surface ops return OperationResult rather than throw, so a `return
    // { ok: false }` would NOT trigger the atomic's rollback — `attachAtomic`
    // sees a resolved promise and commits. Validate-then-mutate keeps the
    // "no node → no mutation" guarantee without relying on rollback.
    if (!graph.getNode(input.nodeId)) {
      return { ok: false, error: { code: 'update-failed', message: `Node ${input.nodeId} not found` } };
    }
    graph.updateComponent(input.nodeId, input.key, input.patch);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'update-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical updateComponent — merges a partial onto a node's scalar component
 * (`transform` / `appearance` / `cornerRadius` / `cornerSmoothing` /
 * `layoutChild` / …). Collection components (fills / strokes / effects) are
 * NOT handled here — `SceneGraph.updateComponent` is a no-op for those; route
 * paint edits through the collection-item op instead. Returns failure when the
 * node id does not exist.
 */
export async function updateComponent(input: UpdateComponentInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Update component', () => _updateComponent(input));
}
