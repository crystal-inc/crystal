import type { RemoveNodeInput, OperationResult } from '@repo/workspace/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

/**
 * Internal logic for removeNode — pure work, no atomic boundary.
 * Use `removeNode` (without underscore) from external callers.
 */
async function _removeNode(input: RemoveNodeInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    // Atomicity: pre-validate every id before mutating. Surface ops return
    // OperationResult rather than throw, so a mid-loop `return { ok: false }`
    // would NOT trigger the atomic's rollback — `attachAtomic` would see a
    // resolved promise and commit the partial removal. Validate-then-mutate
    // makes "all-pass-or-no-mutate" hold without relying on rollback.
    for (const id of input.nodeIds) {
      if (!graph.getNode(id)) {
        return { ok: false, error: { code: 'remove-failed', message: `Node ${id} not found` } };
      }
    }
    for (const id of input.nodeIds) {
      graph.removeNode(id);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'remove-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical removeNode — multi-target. Removes each given node (and its
 * descendants — `SceneGraph.removeNode` is recursive). Returns failure if ANY
 * id is missing (atomicity — partial removal would leave the document in a
 * mixed state); nothing is removed in that case.
 */
export async function removeNode(input: RemoveNodeInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Delete', () => _removeNode(input));
}
