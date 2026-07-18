import type {
  InsertCollectionItemInput,
  UpdateCollectionItemInput,
  RemoveCollectionItemInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { Fill, Stroke, Effect } from '@repo/paint';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * The op's `item` is an untyped record (plugin / LLM-supplied paint object).
 * Engine's `insertCollectionItem` wants a concrete `Fill | Stroke | Effect`;
 * the collection kind picks which. This is the typed-domain boundary — the
 * caller is responsible for the item being shaped correctly for the slot.
 */
type CollectionItemFor = { fills: Fill; strokes: Stroke; effects: Effect };

/**
 * Internal logic for insertCollectionItem — pure work, no atomic boundary.
 * Use `insertCollectionItem` (without underscore) from external callers.
 */
async function _insertCollectionItem(input: InsertCollectionItemInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    // Surface ops return OperationResult rather than throw, so validate-then-mutate
    // keeps the "no node → no mutation" guarantee without relying on rollback.
    if (!graph.getNode(input.nodeId)) {
      return { ok: false, error: { code: 'insert-collection-item-failed', message: `Node ${input.nodeId} not found` } };
    }
    const item = input.item as unknown as CollectionItemFor[typeof input.collection];
    graph.insertCollectionItem(input.nodeId, input.collection, item, input.index);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'insert-collection-item-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Internal logic for updateCollectionItem — pure work, no atomic boundary.
 * Use `updateCollectionItem` (without underscore) from external callers.
 */
async function _updateCollectionItem(input: UpdateCollectionItemInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    if (!graph.getNode(input.nodeId)) {
      return { ok: false, error: { code: 'update-collection-item-failed', message: `Node ${input.nodeId} not found` } };
    }
    graph.updateCollectionItem(input.nodeId, input.collection, input.index, input.patch);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'update-collection-item-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Internal logic for removeCollectionItem — pure work, no atomic boundary.
 * Use `removeCollectionItem` (without underscore) from external callers.
 */
async function _removeCollectionItem(input: RemoveCollectionItemInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    if (!graph.getNode(input.nodeId)) {
      return { ok: false, error: { code: 'remove-collection-item-failed', message: `Node ${input.nodeId} not found` } };
    }
    graph.removeCollectionItem(input.nodeId, input.collection, input.index);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'remove-collection-item-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical insertCollectionItem — appends (or inserts at `index`) a fill /
 * stroke / effect onto a node's collection component. Returns failure when the
 * node id does not exist.
 */
export async function insertCollectionItem(input: InsertCollectionItemInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, `Add ${input.collection} item`, () => _insertCollectionItem(input));
}

/**
 * Canonical updateCollectionItem — merges a partial onto the collection item at
 * `index` (fill / stroke / effect). Returns failure when the node id does not
 * exist; an out-of-range index is a no-op (still `ok`).
 */
export async function updateCollectionItem(input: UpdateCollectionItemInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, `Update ${input.collection} item`, () => _updateCollectionItem(input));
}

/**
 * Canonical removeCollectionItem — removes the collection item at `index`
 * (fill / stroke / effect). Returns failure when the node id does not exist;
 * an out-of-range index is a no-op (still `ok`).
 */
export async function removeCollectionItem(input: RemoveCollectionItemInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, `Remove ${input.collection} item`, () => _removeCollectionItem(input));
}
